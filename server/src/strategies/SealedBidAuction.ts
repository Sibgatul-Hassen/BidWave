import { formatCents } from '../domain/money.ts';
import type { LotPatch, LotRow } from '../domain/types.ts';
import { AuctionStrategy, type BidContext, type Resolution, type Standing, type Verdict } from './AuctionStrategy.ts';

/**
 * Sealed-bid, second-price (Vickrey) auction. Nobody sees anyone else's bid.
 * When the lot closes, the highest bidder wins and pays the *second-highest*
 * bid, or the starting price if there was only one bidder. Under this rule,
 * bidding exactly what the item is worth to you is the best strategy, so
 * nobody needs to snipe and late bids never extend the clock.
 */
export class SealedBidAuction extends AuctionStrategy {
  readonly type = 'SEALED' as const;
  readonly label = 'Sealed';
  readonly summary = 'Secret bids. The highest bidder wins and pays the second-highest bid.';
  readonly revealsBids = false;
  readonly allowsExtension = false;

  askingPrice(): null {
    return null;
  }

  minimumNextBid(lot: LotRow, _now: number, previousOwnBidCents?: number | null): number {
    if (previousOwnBidCents != null) return previousOwnBidCents + lot.min_increment_cents;
    return lot.starting_cents;
  }

  validate(lot: LotRow, amountCents: number, ctx: BidContext): Verdict {
    const min = this.minimumNextBid(lot, ctx.now, ctx.previousOwnBidCents);
    if (amountCents < min) {
      const message =
        ctx.previousOwnBidCents != null
          ? `You can only raise your sealed bid. Bid at least ${formatCents(min)}.`
          : `Sealed bids start at ${formatCents(min)}.`;
      return this.tooLow(min, message);
    }
    return { ok: true, amountCents };
  }

  onAccept(lot: LotRow, bidderId: number, amountCents: number): LotPatch {
    // Track the private leader so closing is cheap. It is never exposed while the lot is open.
    if (lot.current_bidder_id === null || amountCents > lot.current_cents || lot.bid_count === 0) {
      return { current_cents: amountCents, current_bidder_id: bidderId };
    }
    return {};
  }

  resolve(lot: LotRow, standings: Standing[]): Resolution {
    if (standings.length === 0) return { winnerId: null, finalCents: null };
    const ranked = [...standings].sort((a, b) => b.bestCents - a.bestCents || a.firstBidId - b.firstBidId);
    const winner = ranked[0]!;
    const runnerUp = ranked[1];
    const price = runnerUp ? Math.max(runnerUp.bestCents, lot.starting_cents) : lot.starting_cents;
    return { winnerId: winner.bidderId, finalCents: Math.min(price, winner.bestCents) };
  }
}
