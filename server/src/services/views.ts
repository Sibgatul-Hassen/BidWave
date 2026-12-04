import type { Database } from '../db/database.ts';
import type { EventRow, LotRow, LotStatus, StrategyType } from '../domain/types.ts';
import type { LeaderboardService } from '../engine/Leaderboard.ts';
import type { SqliteLotStore } from '../store/SqliteLotStore.ts';
import { DutchAuction } from '../strategies/DutchAuction.ts';
import { strategyFor } from '../strategies/index.ts';

export interface PublicStanding {
  rank: number;
  bidderId: number;
  name: string;
  amountCents: number;
}

export interface PublicLot {
  id: number;
  eventId: number;
  eventTitle: string | null;
  sellerId: number;
  sellerName: string | null;
  title: string;
  description: string;
  category: string;
  artSeed: number;
  strategy: StrategyType;
  strategyLabel: string;
  status: LotStatus;
  startsAt: number;
  endsAt: number;
  originalEndsAt: number;
  extensions: number;
  bidCount: number;
  startingCents: number;
  minIncrementCents: number;
  /** Null while a sealed lot is open. */
  currentCents: number | null;
  minNextCents: number;
  leaderId: number | null;
  leaderName: string | null;
  winnerId: number | null;
  winnerName: string | null;
  finalCents: number | null;
  showcase: boolean;
  withdrawn: boolean;
  dutch: { floorCents: number; dropCents: number; dropIntervalMs: number; nextDropAt: number | null } | null;
}

export interface PublicEvent {
  id: number;
  title: string;
  cause: string;
  description: string;
  goalCents: number;
  accent: string;
  ownerId: number;
  ownerName: string | null;
  raisedCents: number;
  inPlayCents: number;
  lotCount: number;
  liveCount: number;
  closedCount: number;
  /** The always-on practice floor: bot-driven play money, never counted as money raised for causes. */
  practice: boolean;
  /** A room auction is running here right now, so the audience screen opens on this event. */
  showcaseLive: boolean;
}

export interface PublicBid {
  id: number;
  lotId: number;
  bidderName: string | null;
  amountCents: number | null;
  placedAt: number;
}

export interface Activity {
  id: number;
  lotId: number;
  lotTitle: string;
  eventId: number;
  strategy: StrategyType;
  sealed: boolean;
  bidderName: string | null;
  amountCents: number | null;
  placedAt: number;
}

const dutch = new DutchAuction();

export class Views {
  readonly #db: Database;
  readonly #store: SqliteLotStore;
  readonly #leaderboard: LeaderboardService;
  readonly #names = new Map<number, string>();
  readonly #eventTitles = new Map<number, string>();

  constructor(db: Database, store: SqliteLotStore, leaderboard: LeaderboardService) {
    this.#db = db;
    this.#store = store;
    this.#leaderboard = leaderboard;
  }

  name(userId: number | null | undefined): string | null {
    if (userId == null) return null;
    let name = this.#names.get(userId);
    if (name === undefined) {
      name = this.#db.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', userId)?.display_name ?? 'Unknown';
      this.#names.set(userId, name);
    }
    return name;
  }

  eventTitle(eventId: number): string | null {
    let title = this.#eventTitles.get(eventId);
    if (title === undefined) {
      title = this.#db.get<{ title: string }>('SELECT title FROM events WHERE id = ?', eventId)?.title;
      if (title === undefined) return null;
      this.#eventTitles.set(eventId, title);
    }
    return title;
  }

  lot(row: LotRow, now: number): PublicLot {
    const strategy = strategyFor(row.strategy);
    const closed = row.status === 'CLOSED';
    const hidden = !strategy.revealsBids && !closed;
    const isDutch = row.strategy === 'DUTCH';
    const current = hidden ? null : isDutch && !closed ? dutch.askingPrice(row, now) : row.current_cents;
    return {
      id: row.id,
      eventId: row.event_id,
      eventTitle: this.eventTitle(row.event_id),
      sellerId: row.seller_id,
      sellerName: this.name(row.seller_id),
      title: row.title,
      description: row.description,
      category: row.category,
      artSeed: row.art_seed,
      strategy: row.strategy,
      strategyLabel: strategy.label,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      originalEndsAt: row.original_ends_at,
      extensions: row.extensions,
      bidCount: row.bid_count,
      startingCents: row.starting_cents,
      minIncrementCents: row.min_increment_cents,
      currentCents: current,
      minNextCents: strategy.minimumNextBid(row, now),
      leaderId: hidden || row.bid_count === 0 ? null : row.current_bidder_id,
      leaderName: hidden || row.bid_count === 0 ? null : this.name(row.current_bidder_id),
      winnerId: closed ? row.winner_id : null,
      winnerName: closed ? this.name(row.winner_id) : null,
      finalCents: closed ? row.final_cents : null,
      showcase: row.is_showcase === 1,
      withdrawn: row.withdrawn === 1,
      dutch: isDutch
        ? {
            floorCents: row.floor_cents,
            dropCents: row.drop_cents,
            dropIntervalMs: row.drop_interval_ms,
            nextDropAt: closed ? null : dutch.nextDropAt(row, now),
          }
        : null,
    };
  }

  /** Top bidders. Hidden (null) for a sealed lot until it closes. */
  standings(row: LotRow, k = 5): PublicStanding[] | null {
    const strategy = strategyFor(row.strategy);
    if (!strategy.revealsBids && row.status !== 'CLOSED') return null;
    const entries = strategy.revealsBids
      ? this.#leaderboard.top(row.id, k)
      : this.#store.standingsSync(row.id).slice(0, k).map((s) => ({ bidderId: s.bidderId, amountCents: s.bestCents, bidId: s.firstBidId }));
    return entries.map((e, i) => ({ rank: i + 1, bidderId: e.bidderId, name: this.name(e.bidderId) ?? 'Unknown', amountCents: e.amountCents }));
  }

  recentBids(row: LotRow, limit = 12): PublicBid[] {
    const hidden = !strategyFor(row.strategy).revealsBids && row.status !== 'CLOSED';
    const rows = this.#db.all<{ id: number; bidder_id: number; amount_cents: number; placed_at: number }>(
      'SELECT id, bidder_id, amount_cents, placed_at FROM bids WHERE lot_id = ? AND accepted = 1 ORDER BY id DESC LIMIT ?',
      row.id,
      limit,
    );
    return rows.map((b) => ({
      id: b.id,
      lotId: row.id,
      bidderName: hidden ? null : this.name(b.bidder_id),
      amountCents: hidden ? null : b.amount_cents,
      placedAt: b.placed_at,
    }));
  }

  event(row: EventRow): PublicEvent {
    const totals = this.#db.get<{ raised: number; in_play: number; lots: number; live: number; closed: number; showcase: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN l.status = 'CLOSED' AND l.winner_id IS NOT NULL AND (? = 1 OR w.is_demo < 2) THEN l.final_cents END), 0) AS raised,
         COALESCE(SUM(CASE WHEN l.status = 'ACTIVE' AND l.strategy = 'ENGLISH' AND l.bid_count > 0 AND (? = 1 OR c.is_demo < 2) THEN l.current_cents END), 0) AS in_play,
         COUNT(*) AS lots,
         COALESCE(SUM(l.status = 'ACTIVE'), 0) AS live,
         COALESCE(SUM(l.status = 'CLOSED'), 0) AS closed,
         COALESCE(SUM(l.status = 'ACTIVE' AND l.is_showcase = 1), 0) AS showcase
       FROM lots l
       LEFT JOIN users w ON w.id = l.winner_id
       LEFT JOIN users c ON c.id = l.current_bidder_id
       WHERE l.event_id = ?`,
      // Bot money is play money: it only ever counts inside the practice floor's own total.
      row.is_practice,
      row.is_practice,
      row.id,
    );
    return {
      id: row.id,
      title: row.title,
      cause: row.cause,
      description: row.description,
      goalCents: row.goal_cents,
      accent: row.accent,
      ownerId: row.owner_id,
      ownerName: this.name(row.owner_id),
      raisedCents: totals?.raised ?? 0,
      inPlayCents: totals?.in_play ?? 0,
      lotCount: totals?.lots ?? 0,
      liveCount: totals?.live ?? 0,
      closedCount: totals?.closed ?? 0,
      practice: row.is_practice === 1,
      showcaseLive: (totals?.showcase ?? 0) > 0,
    };
  }

  activity(limit = 20, eventId?: number): Activity[] {
    const rows = this.#db.all<{
      id: number;
      lot_id: number;
      bidder_id: number;
      amount_cents: number;
      placed_at: number;
      title: string;
      event_id: number;
      strategy: StrategyType;
      status: LotStatus;
    }>(
      `SELECT b.id, b.lot_id, b.bidder_id, b.amount_cents, b.placed_at, l.title, l.event_id, l.strategy, l.status
         FROM bids b JOIN lots l ON l.id = b.lot_id
        WHERE b.accepted = 1 ${eventId ? 'AND l.event_id = ?' : ''}
        ORDER BY b.id DESC LIMIT ?`,
      ...(eventId ? [eventId, limit] : [limit]),
    );
    return rows.map((r) => {
      const sealed = r.strategy === 'SEALED' && r.status !== 'CLOSED';
      return {
        id: r.id,
        lotId: r.lot_id,
        lotTitle: r.title,
        eventId: r.event_id,
        strategy: r.strategy,
        sealed,
        bidderName: sealed ? null : this.name(r.bidder_id),
        amountCents: sealed ? null : r.amount_cents,
        placedAt: r.placed_at,
      };
    });
  }

  forgetName(userId: number): void {
    this.#names.delete(userId);
  }

  forgetEventTitle(eventId: number): void {
    this.#eventTitles.delete(eventId);
  }
}
