import type { LotPatch, LotRow } from '../domain/types.ts';
import type { Standing } from '../strategies/AuctionStrategy.ts';

export interface NewBid {
  lotId: number;
  bidderId: number;
  amountCents: number;
  placedAt: number;
}

/**
 * What the bid engine needs from storage. The interface is async on purpose:
 * real database drivers are, and each `await` is a point where another
 * request can interleave. The engine must be correct under that, which is
 * the whole point of the per-lot lock.
 */
export interface LotStore {
  getLot(id: number): Promise<LotRow | undefined>;
  /** Sealed-bid: a bidder's best accepted bid on a lot. */
  ownBestBid(lotId: number, bidderId: number): Promise<number | null>;
  /** Each bidder's best accepted bid on a lot, used to resolve sealed auctions. */
  standings(lotId: number): Promise<Standing[]>;
  /**
   * Atomically apply `patch` and store the accepted bid, but only if the lot's
   * version is still `lot.version`. Otherwise throw VersionConflictError.
   */
  commitAcceptedBid(lot: LotRow, patch: LotPatch, bid: NewBid): Promise<{ bidId: number; lot: LotRow }>;
  recordRejectedBid(bid: NewBid, reason: string): Promise<void>;
  /** Version-checked update used for opening and closing lots. */
  updateLot(lot: LotRow, patch: LotPatch): Promise<LotRow>;
}

/** Whitelisted column names a patch may write; SQL is never built from arbitrary keys. */
export const PATCH_COLUMNS = [
  'current_cents',
  'current_bidder_id',
  'ends_at',
  'extensions',
  'status',
  'winner_id',
  'final_cents',
  'withdrawn',
  'title',
  'description',
  'category',
] as const satisfies readonly (keyof LotPatch)[];
