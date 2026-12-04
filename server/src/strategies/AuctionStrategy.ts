import type { LotPatch, LotRow, RejectCode, StrategyType } from '../domain/types.ts';

export interface BidContext {
  now: number;
  bidderId: number;
  /** Sealed-bid only: this bidder's current sealed bid on the lot, if any. */
  previousOwnBidCents: number | null;
}

export type Verdict =
  | { ok: true; amountCents: number }
  | { ok: false; code: RejectCode; message: string; minNextCents?: number };

/** One bidder's best bid on a lot, used to resolve the winner. */
export interface Standing {
  bidderId: number;
  bestCents: number;
  /** Id of the bid that first reached `bestCents`, the tie-breaker (earlier wins). */
  firstBidId: number;
}

export interface Resolution {
  winnerId: number | null;
  finalCents: number | null;
}

/**
 * Strategy pattern: everything that differs between auction formats lives
 * behind this abstract class. The bid engine never branches on the format.
 * It asks the strategy to validate, apply and resolve, so adding a new format
 * means adding one subclass.
 */
export abstract class AuctionStrategy {
  abstract readonly type: StrategyType;
  abstract readonly label: string;
  abstract readonly summary: string;
  /** Are amounts and bidder names public while the lot is open? */
  abstract readonly revealsBids: boolean;
  /** May a late bid trigger an anti-sniping extension? */
  abstract readonly allowsExtension: boolean;

  /** The price bidders see right now, or null if it is secret. */
  abstract askingPrice(lot: LotRow, now: number): number | null;

  /** The smallest amount the next bid must reach. */
  abstract minimumNextBid(lot: LotRow, now: number, previousOwnBidCents?: number | null): number;

  /** Decide whether a bid is acceptable, and what amount is actually charged. */
  abstract validate(lot: LotRow, amountCents: number, ctx: BidContext): Verdict;

  /** The lot fields that change when a bid is accepted. */
  abstract onAccept(lot: LotRow, bidderId: number, amountCents: number, now: number): LotPatch;

  /** Work out the winner and price once the lot's time is up. */
  abstract resolve(lot: LotRow, standings: Standing[]): Resolution;

  protected tooLow(minNextCents: number, message: string): Verdict {
    return { ok: false, code: 'TOO_LOW', message, minNextCents };
  }
}
