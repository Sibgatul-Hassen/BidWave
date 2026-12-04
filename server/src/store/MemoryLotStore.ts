import { VersionConflictError } from '../domain/errors.ts';
import type { LotPatch, LotRow } from '../domain/types.ts';
import type { Standing } from '../strategies/AuctionStrategy.ts';
import type { LotStore, NewBid } from './LotStore.ts';

export interface MemoryStoreOptions {
  /** Each read/write waits a random 0..latencyMs, imitating a networked database. */
  latencyMs?: number;
  /** When false, writes skip the optimistic version check (used to demonstrate the race). */
  checkVersion?: boolean;
}

export interface StoredBid extends NewBid {
  id: number;
  accepted: boolean;
  reason?: string;
}

const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * An in-memory store with optional artificial latency. The Concurrency Lab
 * and the tests use it to make race windows wide and reproducible, without
 * touching the real database.
 */
export class MemoryLotStore implements LotStore {
  readonly lots = new Map<number, LotRow>();
  readonly bids: StoredBid[] = [];
  readonly latencyMs: number;
  readonly checkVersion: boolean;
  #nextBidId = 1;

  constructor(options: MemoryStoreOptions = {}) {
    this.latencyMs = options.latencyMs ?? 0;
    this.checkVersion = options.checkVersion ?? true;
  }

  /**
   * Simulated round-trip to a database. setTimeout is far too coarse for
   * millisecond latencies on some platforms (Windows rounds up to ~15 ms), so
   * we yield to the event loop repeatedly until the target time passes. Every
   * yield is a point where other in-flight bids can interleave, which is
   * exactly the window a real async driver opens.
   */
  async #io(): Promise<void> {
    if (this.latencyMs <= 0) {
      await Promise.resolve();
      return;
    }
    const until = performance.now() + Math.random() * this.latencyMs;
    do await yieldToLoop();
    while (performance.now() < until);
  }

  put(lot: LotRow): void {
    this.lots.set(lot.id, { ...lot });
  }

  async getLot(id: number): Promise<LotRow | undefined> {
    await this.#io();
    const lot = this.lots.get(id);
    return lot ? { ...lot } : undefined; // a snapshot, exactly like a row read from a DB
  }

  async ownBestBid(lotId: number, bidderId: number): Promise<number | null> {
    await this.#io();
    let best: number | null = null;
    for (const b of this.bids) {
      if (b.lotId === lotId && b.bidderId === bidderId && b.accepted && (best === null || b.amountCents > best)) {
        best = b.amountCents;
      }
    }
    return best;
  }

  async standings(lotId: number): Promise<Standing[]> {
    await this.#io();
    const best = new Map<number, Standing>();
    for (const b of this.bids) {
      if (b.lotId !== lotId || !b.accepted) continue;
      const current = best.get(b.bidderId);
      if (!current || b.amountCents > current.bestCents) {
        best.set(b.bidderId, { bidderId: b.bidderId, bestCents: b.amountCents, firstBidId: b.id });
      }
    }
    return [...best.values()].sort((a, b) => b.bestCents - a.bestCents || a.firstBidId - b.firstBidId);
  }

  async commitAcceptedBid(lot: LotRow, patch: LotPatch, bid: NewBid): Promise<{ bidId: number; lot: LotRow }> {
    await this.#io();
    // Everything below is synchronous, so it is atomic just like a DB transaction.
    const live = this.lots.get(lot.id);
    if (!live) throw new Error(`lot ${lot.id} vanished`);
    if (this.checkVersion && live.version !== lot.version) throw new VersionConflictError(lot.id);
    const updated: LotRow = {
      ...live,
      ...patch,
      bid_count: live.bid_count + 1,
      version: live.version + 1,
    };
    this.lots.set(lot.id, updated);
    const id = this.#nextBidId++;
    this.bids.push({ ...bid, id, accepted: true });
    return { bidId: id, lot: { ...updated } };
  }

  async recordRejectedBid(bid: NewBid, reason: string): Promise<void> {
    this.bids.push({ ...bid, id: this.#nextBidId++, accepted: false, reason });
  }

  async updateLot(lot: LotRow, patch: LotPatch): Promise<LotRow> {
    await this.#io();
    const live = this.lots.get(lot.id);
    if (!live) throw new Error(`lot ${lot.id} vanished`);
    if (this.checkVersion && live.version !== lot.version) throw new VersionConflictError(lot.id);
    const updated: LotRow = { ...live, ...patch, version: live.version + 1 };
    this.lots.set(lot.id, updated);
    return { ...updated };
  }
}

/** Build a lot row with sensible defaults, for tests and the lab. */
export function makeLot(overrides: Partial<LotRow> & Pick<LotRow, 'id'>): LotRow {
  const now = Date.now();
  const starting = overrides.starting_cents ?? 10_000;
  return {
    event_id: 1,
    seller_id: 1,
    title: `Lot ${overrides.id}`,
    description: 'Test lot',
    category: 'Art',
    art_seed: overrides.id,
    strategy: 'ENGLISH',
    starting_cents: starting,
    min_increment_cents: 500,
    current_cents: starting,
    current_bidder_id: null,
    floor_cents: 0,
    drop_cents: 0,
    drop_interval_ms: 0,
    starts_at: now - 1_000,
    ends_at: now + 60 * 60_000,
    original_ends_at: now + 60 * 60_000,
    extensions: 0,
    bid_count: 0,
    status: 'ACTIVE',
    winner_id: null,
    final_cents: null,
    is_showcase: 0,
    withdrawn: 0,
    version: 0,
    created_at: now,
    ...overrides,
  };
}
