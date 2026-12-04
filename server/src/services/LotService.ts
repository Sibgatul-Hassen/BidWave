import { randomInt } from 'node:crypto';
import type { Database } from '../db/database.ts';
import { badRequest } from '../domain/errors.ts';
import type { EventRow, LotRow, StrategyType } from '../domain/types.ts';
import type { Publish } from '../engine/events.ts';
import { audit } from './audit.ts';

export interface CreateEventInput {
  title: string;
  cause: string;
  description?: string;
  goalCents: number;
  accent?: string;
  /** Server-side only: marks the bot-driven practice floor. Never accepted from a request. */
  practice?: boolean;
}

export interface CreateLotInput {
  eventId: number;
  sellerId: number;
  title: string;
  description: string;
  category: string;
  strategy: StrategyType;
  startingCents: number;
  minIncrementCents: number;
  durationMs: number;
  /** 0 opens immediately; otherwise the lot is SCHEDULED and the clock opens it. */
  startsInMs?: number;
  floorCents?: number;
  dropCents?: number;
  dropIntervalMs?: number;
  showcase?: boolean;
}

export class LotService {
  readonly #db: Database;
  readonly #publish: Publish;
  readonly #clock: () => number;

  constructor(db: Database, publish: Publish, clock: () => number = Date.now) {
    this.#db = db;
    this.#publish = publish;
    this.#clock = clock;
  }

  createEvent(ownerId: number, input: CreateEventInput): EventRow {
    const now = this.#clock();
    const { lastId } = this.#db.run(
      'INSERT INTO events (owner_id, title, cause, description, goal_cents, accent, is_practice, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ownerId,
      input.title,
      input.cause,
      input.description ?? '',
      input.goalCents,
      input.accent ?? 'flare',
      input.practice ? 1 : 0,
      now,
    );
    audit(this.#db, ownerId, 'EVENT_CREATED', `Created event "${input.title}"`, now);
    return this.#db.get<EventRow>('SELECT * FROM events WHERE id = ?', lastId)!;
  }

  createLot(input: CreateLotInput, opts: { publish?: boolean; audit?: boolean } = {}): LotRow {
    const now = this.#clock();
    const startsAt = now + Math.max(0, input.startsInMs ?? 0);
    const endsAt = startsAt + input.durationMs;
    const isDutch = input.strategy === 'DUTCH';
    if (isDutch) {
      const floor = input.floorCents ?? 0;
      if (floor <= 0 || floor >= input.startingCents) throw badRequest('A Dutch floor price must be above zero and below the starting price.');
      if (!input.dropCents || input.dropCents <= 0) throw badRequest('A Dutch auction needs a price drop above zero.');
      if (!input.dropIntervalMs || input.dropIntervalMs < 2_000) throw badRequest('Price drops must be at least 2 seconds apart.');
    }
    const { lastId } = this.#db.run(
      `INSERT INTO lots (event_id, seller_id, title, description, category, art_seed, strategy, starting_cents,
                         min_increment_cents, current_cents, floor_cents, drop_cents, drop_interval_ms,
                         starts_at, ends_at, original_ends_at, status, is_showcase, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      input.eventId,
      input.sellerId,
      input.title,
      input.description,
      input.category,
      randomInt(1, 2_000_000_000),
      input.strategy,
      input.startingCents,
      input.minIncrementCents,
      input.startingCents,
      isDutch ? input.floorCents! : 0,
      isDutch ? input.dropCents! : 0,
      isDutch ? input.dropIntervalMs! : 0,
      startsAt,
      endsAt,
      endsAt,
      startsAt > now ? 'SCHEDULED' : 'ACTIVE',
      input.showcase ? 1 : 0,
      now,
    );
    const lot = this.#db.get<LotRow>('SELECT * FROM lots WHERE id = ?', lastId)!;
    if (opts.audit !== false) audit(this.#db, input.sellerId, 'LOT_CREATED', `Listed "${input.title}" (${input.strategy})`, now);
    if (opts.publish !== false) this.#publish({ kind: 'created', lot });
    return lot;
  }
}
