import { formatCents } from '../domain/money.ts';
import type { LotPatch, LotRow } from '../domain/types.ts';
import { AuctionStrategy, type BidContext, type Resolution, type Verdict } from './AuctionStrategy.ts';

/**
 * Descending-clock auction: the asking price starts high and drops by a fixed
 * step at a fixed interval, down to a floor. The first bidder to accept the
 * current price wins immediately, and the lot closes on the spot.
 */
export class DutchAuction extends AuctionStrategy {
  readonly type = 'DUTCH' as const;
  readonly label = 'Dutch';
  readonly summary = 'The price falls on a clock. The first bidder to accept the current price wins instantly.';
  readonly revealsBids = true;
  readonly allowsExtension = false;

  askingPrice(lot: LotRow, now: number): number {
    if (lot.bid_count > 0) return lot.current_cents;
    const elapsed = Math.max(0, now - lot.starts_at);
    const steps = lot.drop_interval_ms > 0 ? Math.floor(elapsed / lot.drop_interval_ms) : 0;
    return Math.max(lot.floor_cents, lot.starting_cents - steps * lot.drop_cents);
  }

  /** When the next price drop happens, or null once the floor is reached. */
  nextDropAt(lot: LotRow, now: number): number | null {
    if (lot.bid_count > 0 || this.askingPrice(lot, now) <= lot.floor_cents || lot.drop_interval_ms <= 0) return null;
    const elapsed = Math.max(0, now - lot.starts_at);
    return lot.starts_at + (Math.floor(elapsed / lot.drop_interval_ms) + 1) * lot.drop_interval_ms;
  }

  minimumNextBid(lot: LotRow, now: number): number {
    return this.askingPrice(lot, now);
  }

  validate(lot: LotRow, amountCents: number, ctx: BidContext): Verdict {
    if (lot.bid_count > 0) {
      return { ok: false, code: 'NOT_ACTIVE', message: 'Someone accepted the price first. This lot is sold.' };
    }
    const asking = this.askingPrice(lot, ctx.now);
    if (amountCents < asking) {
      return this.tooLow(asking, `The current price is ${formatCents(asking)}.`);
    }
    // The buyer pays the clock price, never more, even if they typed a higher number.
    return { ok: true, amountCents: asking };
  }

  onAccept(_lot: LotRow, bidderId: number, amountCents: number): LotPatch {
    return {
      current_cents: amountCents,
      current_bidder_id: bidderId,
      status: 'CLOSED',
      winner_id: bidderId,
      final_cents: amountCents,
    };
  }

  resolve(lot: LotRow): Resolution {
    if (lot.current_bidder_id === null) return { winnerId: null, finalCents: null };
    return { winnerId: lot.current_bidder_id, finalCents: lot.current_cents };
  }
}
