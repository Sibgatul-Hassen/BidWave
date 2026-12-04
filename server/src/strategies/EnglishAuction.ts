import { formatCents } from '../domain/money.ts';
import type { LotPatch, LotRow } from '../domain/types.ts';
import { AuctionStrategy, type BidContext, type Resolution, type Verdict } from './AuctionStrategy.ts';

/** Classic open ascending auction: highest bid when the clock runs out wins and pays its bid. */
export class EnglishAuction extends AuctionStrategy {
  readonly type = 'ENGLISH' as const;
  readonly label = 'English';
  readonly summary = 'Open ascending bids. The highest bid when the clock runs out wins.';
  readonly revealsBids = true;
  readonly allowsExtension = true;

  askingPrice(lot: LotRow): number {
    return lot.current_cents;
  }

  minimumNextBid(lot: LotRow): number {
    return lot.bid_count === 0 ? lot.starting_cents : lot.current_cents + lot.min_increment_cents;
  }

  validate(lot: LotRow, amountCents: number, ctx: BidContext): Verdict {
    if (lot.current_bidder_id === ctx.bidderId && lot.bid_count > 0) {
      return { ok: false, code: 'INVALID', message: 'You are already the highest bidder.' };
    }
    const min = this.minimumNextBid(lot);
    if (amountCents < min) {
      return this.tooLow(min, `Bid too low. The next bid must be at least ${formatCents(min)}.`);
    }
    return { ok: true, amountCents };
  }

  onAccept(_lot: LotRow, bidderId: number, amountCents: number): LotPatch {
    return { current_cents: amountCents, current_bidder_id: bidderId };
  }

  resolve(lot: LotRow): Resolution {
    if (lot.current_bidder_id === null || lot.bid_count === 0) return { winnerId: null, finalCents: null };
    return { winnerId: lot.current_bidder_id, finalCents: lot.current_cents };
  }
}
