import type { EngineConfig } from '../config.ts';
import { VersionConflictError } from '../domain/errors.ts';
import { MAX_BID_CENTS } from '../domain/money.ts';
import type { LotPatch, LotRow, RejectCode } from '../domain/types.ts';
import type { BoundedExecutor } from '../concurrency/BoundedExecutor.ts';
import type { Lock } from '../concurrency/KeyedMutex.ts';
import type { LotStore } from '../store/LotStore.ts';
import { strategyFor } from '../strategies/index.ts';
import type { Publish } from './events.ts';
import type { FraudGuard } from './FraudDetector.ts';
import type { LeaderboardService } from './Leaderboard.ts';

export type BidResult =
  | { status: 'ACCEPTED'; lot: LotRow; bidId: number; amountCents: number; extended: boolean }
  | { status: 'REJECTED'; code: RejectCode; message: string; minNextCents?: number; lot?: LotRow };

/** The changed lot, or why it could not be changed. */
export type ChangeResult = LotRow | 'CLOSED' | 'HAS_BIDS';

export interface BidEngineDeps {
  store: LotStore;
  locks: Lock;
  executor: BoundedExecutor;
  config: EngineConfig;
  clock?: () => number;
  publish?: Publish;
  fraud?: FraudGuard;
  leaderboard?: LeaderboardService;
}

const reject = (code: RejectCode, message: string, extra: { minNextCents?: number; lot?: LotRow } = {}): BidResult => ({
  status: 'REJECTED',
  code,
  message,
  ...extra,
});

/**
 * The race-safe bid engine. A bid travels:
 *
 *   HTTP thread -> BoundedExecutor (≤ N in flight) -> KeyedMutex(lotId) -> critical section
 *
 * Inside the critical section we read the lot, validate it with the lot's
 * strategy, apply anti-sniping, and commit with a version-checked UPDATE.
 * Two independent layers guard against lost updates:
 *   1. the per-lot lock (no two bids on one lot interleave), and
 *   2. the optimistic `version` check in the database (a backstop against
 *      any writer that bypasses the lock, such as another process).
 * Events are published *inside* the lock, so every client sees bids in
 * exactly the order they were committed, and prices never jump backwards.
 */
export interface EngineStats {
  accepted: number;
  rejected: number;
  /** Optimistic-lock failures. With the per-lot lock in place this should stay at 0. */
  conflicts: number;
  extensions: number;
}

export class BidEngine {
  readonly #d: Required<Pick<BidEngineDeps, 'store' | 'locks' | 'executor' | 'config' | 'clock'>> & BidEngineDeps;
  readonly #stats: EngineStats = { accepted: 0, rejected: 0, conflicts: 0, extensions: 0 };

  constructor(deps: BidEngineDeps) {
    this.#d = { clock: Date.now, ...deps };
  }

  stats(): EngineStats {
    return { ...this.#stats };
  }

  async placeBid(lotId: number, bidderId: number, amountCents: number): Promise<BidResult> {
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_BID_CENTS) {
      this.#stats.rejected++;
      return reject('INVALID', 'Enter a valid bid amount.');
    }
    const { executor, locks } = this.#d;
    const result = await executor.submit(() => locks.run(lotId, () => this.#critical(lotId, bidderId, amountCents)));
    if (result.status === 'ACCEPTED') {
      this.#stats.accepted++;
      if (result.extended) this.#stats.extensions++;
    } else {
      this.#stats.rejected++;
      if (result.code === 'CONFLICT') this.#stats.conflicts++;
    }
    return result;
  }

  async #critical(lotId: number, bidderId: number, amountCents: number): Promise<BidResult> {
    const { store, config, clock, fraud, publish, leaderboard } = this.#d;
    const now = clock();

    const lot = await store.getLot(lotId);
    if (!lot) return reject('NOT_FOUND', 'That lot does not exist.');

    if (lot.seller_id === bidderId) {
      fraud?.flagSelfBid(bidderId, lotId);
      return reject('SELF_BID', 'Sellers cannot bid on their own lots.', { lot });
    }
    if (lot.status === 'SCHEDULED' || now < lot.starts_at) {
      return reject('NOT_ACTIVE', 'Bidding on this lot has not opened yet.', { lot });
    }
    if (lot.status !== 'ACTIVE' || now >= lot.ends_at) {
      return reject('NOT_ACTIVE', 'Bidding on this lot has closed.', { lot });
    }
    if (fraud && !fraud.checkVelocity(bidderId, lotId, now)) {
      return reject('TOO_FAST', 'You are bidding very quickly. Take a breath and try again in a few seconds.', { lot });
    }

    const strategy = strategyFor(lot.strategy);
    const previousOwnBidCents = strategy.revealsBids ? null : await store.ownBestBid(lotId, bidderId);
    const verdict = strategy.validate(lot, amountCents, { now, bidderId, previousOwnBidCents });
    const attempt = { lotId, bidderId, amountCents, placedAt: now };
    if (!verdict.ok) {
      await store.recordRejectedBid(attempt, verdict.code);
      return reject(verdict.code, verdict.message, { minNextCents: verdict.minNextCents, lot });
    }

    const patch = strategy.onAccept(lot, bidderId, verdict.amountCents, now);
    let extended = false;
    if (
      strategy.allowsExtension &&
      lot.ends_at - now <= config.antiSnipeWindowMs &&
      lot.extensions < config.maxExtensions
    ) {
      // Anti-sniping: a last-second bid pushes the deadline back, so everyone gets a fair chance to respond.
      patch.ends_at = lot.ends_at + config.antiSnipeExtensionMs;
      patch.extensions = lot.extensions + 1;
      extended = true;
    }

    try {
      const committed = await store.commitAcceptedBid(lot, patch, { ...attempt, amountCents: verdict.amountCents });
      leaderboard?.record(lotId, bidderId, verdict.amountCents, committed.bidId);
      publish?.({
        kind: 'bid',
        lot: committed.lot,
        bid: { id: committed.bidId, bidderId, amountCents: verdict.amountCents, placedAt: now },
        extended,
      });
      if (committed.lot.status === 'CLOSED') publish?.({ kind: 'closed', lot: committed.lot });
      return { status: 'ACCEPTED', lot: committed.lot, bidId: committed.bidId, amountCents: verdict.amountCents, extended };
    } catch (error) {
      if (error instanceof VersionConflictError) {
        return reject('CONFLICT', 'The price just moved. Check the new price and try again.', { lot });
      }
      throw error;
    }
  }

  /** Edit a lot's text. Only before the first bid, so nobody ends up bidding on something else. */
  edit(lotId: number, patch: Pick<LotPatch, 'title' | 'description' | 'category'>): Promise<ChangeResult> {
    return this.#change(lotId, patch, false);
  }

  /** Take a lot down without a winner. Sellers may only do this before the first bid; admins always can. */
  withdraw(lotId: number, evenWithBids: boolean): Promise<ChangeResult> {
    return this.#change(lotId, { status: 'CLOSED', winner_id: null, final_cents: null, withdrawn: 1 }, evenWithBids);
  }

  /** Runs under the lot's lock, so a change can never race a bid. */
  #change(lotId: number, patch: LotPatch, evenWithBids: boolean): Promise<ChangeResult> {
    const { locks, store, publish } = this.#d;
    return locks.run(lotId, async () => {
      const lot = await store.getLot(lotId);
      if (!lot || lot.status === 'CLOSED') return 'CLOSED';
      if (lot.bid_count > 0 && !evenWithBids) return 'HAS_BIDS';
      const changed = await store.updateLot(lot, patch);
      publish?.({ kind: changed.status === 'CLOSED' ? 'closed' : 'updated', lot: changed });
      return changed;
    });
  }

  /** Open a scheduled lot whose start time has arrived. Runs under the lot's lock. */
  openIfDue(lotId: number): Promise<LotRow | null> {
    const { locks, store, clock, publish } = this.#d;
    return locks.run(lotId, async () => {
      const lot = await store.getLot(lotId);
      if (!lot || lot.status !== 'SCHEDULED' || clock() < lot.starts_at) return null;
      const opened = await store.updateLot(lot, { status: 'ACTIVE' });
      publish?.({ kind: 'opened', lot: opened });
      return opened;
    });
  }

  /** Close an expired lot and resolve its winner via its strategy. Runs under the lot's lock. */
  closeIfExpired(lotId: number): Promise<LotRow | null> {
    const { locks, store, clock, publish } = this.#d;
    return locks.run(lotId, async () => {
      const lot = await store.getLot(lotId);
      if (!lot || lot.status !== 'ACTIVE' || clock() < lot.ends_at) return null;
      const strategy = strategyFor(lot.strategy);
      const standings = strategy.revealsBids ? [] : await store.standings(lotId);
      const { winnerId, finalCents } = strategy.resolve(lot, standings);
      const closed = await store.updateLot(lot, { status: 'CLOSED', winner_id: winnerId, final_cents: finalCents });
      publish?.({ kind: 'closed', lot: closed });
      return closed;
    });
  }
}
