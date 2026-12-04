import type { Database } from '../db/database.ts';
import { CATALOG } from '../db/catalog.ts';
import type { LotRow, StrategyType } from '../domain/types.ts';
import type { BidEngine } from '../engine/BidEngine.ts';
import { strategyFor } from '../strategies/index.ts';
import type { LotService } from './LotService.ts';

const MIN = 60_000;

/**
 * Keeps the practice floor alive for demos and project-show screens:
 *  - clearly labelled bot accounts ("Coral · bot") bid every few seconds,
 *    through the *real* bid engine (same locks, same validation, same broadcasts);
 *  - when the floor runs low on live lots, new lots are listed automatically.
 * Bots never bid in a lot's final 25 seconds, so humans always get the last word.
 * Disable with DEMO_MODE=off.
 */
export class DemoActivity {
  readonly #db: Database;
  readonly #engine: BidEngine;
  readonly #lots: LotService;
  readonly #clock: () => number;
  readonly #random: () => number;
  #timer: NodeJS.Timeout | null = null;
  #nextBidAt = 0;
  #nextSupplyAt = 0;
  #busy = false;

  constructor(opts: { db: Database; engine: BidEngine; lots: LotService; clock?: () => number; random?: () => number }) {
    this.#db = opts.db;
    this.#engine = opts.engine;
    this.#lots = opts.lots;
    this.#clock = opts.clock ?? Date.now;
    this.#random = opts.random ?? Math.random;
  }

  start(): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), 1_000);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async tick(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const now = this.#clock();
      if (now >= this.#nextSupplyAt) {
        this.ensureSupply();
        this.#nextSupplyAt = now + 15_000;
      }
      if (now >= this.#nextBidAt) {
        await this.botBid();
        this.#nextBidAt = now + 2_500 + this.#random() * 5_500;
      }
    } catch (error) {
      console.error('[demo] tick failed:', error instanceof Error ? error.message : error);
    } finally {
      this.#busy = false;
    }
  }

  #pick<T>(items: T[]): T | undefined {
    return items[Math.floor(this.#random() * items.length)];
  }

  async botBid(): Promise<void> {
    const now = this.#clock();
    const bots = this.#db.all<{ id: number }>('SELECT id FROM users WHERE is_demo = 2');
    if (bots.length === 0) return;
    const candidates = this.#db.all<LotRow>(
      // Practice floor only: bots must never compete with people for a real seller's lot.
      `SELECT l.* FROM lots l JOIN events e ON e.id = l.event_id
        WHERE e.is_practice = 1 AND l.is_showcase = 0 AND l.status = 'ACTIVE' AND l.ends_at - ? > 25000 AND l.starts_at <= ?`,
      now,
      now,
    );
    const lot = this.#pick(candidates);
    if (!lot) return;
    const strategy = strategyFor(lot.strategy);
    const bot = this.#pick(bots.filter((b) => b.id !== lot.current_bidder_id && b.id !== lot.seller_id));
    if (!bot) return;

    let amount: number | null = null;
    if (lot.strategy === 'ENGLISH') {
      if (lot.current_cents > lot.starting_cents * 4) return; // leave room for humans
      amount = strategy.minimumNextBid(lot, now) + lot.min_increment_cents * Math.floor(this.#random() * 3);
    } else if (lot.strategy === 'DUTCH') {
      const ask = strategy.askingPrice(lot, now) ?? 0;
      if (ask <= lot.floor_cents + lot.drop_cents * 2 && this.#random() < 0.2) amount = ask;
    } else if (this.#random() < 0.25) {
      amount = lot.starting_cents + lot.min_increment_cents * Math.floor(1 + this.#random() * 8);
    }
    if (amount !== null) await this.#engine.placeBid(lot.id, bot.id, amount);
  }

  /** Keep at least four open lots on the practice floor. */
  ensureSupply(): void {
    const floor = this.#db.get<{ id: number; owner_id: number }>('SELECT id, owner_id FROM events WHERE is_practice = 1');
    if (!floor) return;
    const open = this.#db.all<{ title: string }>(
      "SELECT title FROM lots WHERE event_id = ? AND status IN ('ACTIVE','SCHEDULED')",
      floor.id,
    );
    if (open.length >= 4) return;
    const taken = new Set(open.map((l) => l.title));
    const item = this.#pick(CATALOG.filter((c) => !taken.has(c.title)));
    if (!item) return;
    const roll = this.#random();
    const strategy: StrategyType = roll < 0.7 ? 'ENGLISH' : roll < 0.85 ? 'DUTCH' : 'SEALED';
    const durationMs = Math.round((3 + this.#random() * 6) * MIN);
    const increment = item.startingCents >= 10_000 ? 500 : 250;
    this.#lots.createLot(
      {
        eventId: floor.id,
        sellerId: floor.owner_id,
        title: item.title,
        description: item.description,
        category: item.category,
        strategy,
        startingCents: strategy === 'DUTCH' ? item.startingCents * 3 : item.startingCents,
        minIncrementCents: increment,
        durationMs,
        floorCents: strategy === 'DUTCH' ? item.startingCents : undefined,
        dropCents: strategy === 'DUTCH' ? Math.max(100, Math.round(item.startingCents / 1000) * 100) : undefined,
        dropIntervalMs: strategy === 'DUTCH' ? 15_000 : undefined,
      },
      { audit: false },
    );
  }
}
