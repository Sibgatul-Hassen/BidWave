import type { Database, SqlParam } from '../db/database.ts';
import { VersionConflictError } from '../domain/errors.ts';
import type { LotPatch, LotRow } from '../domain/types.ts';
import type { Standing } from '../strategies/AuctionStrategy.ts';
import { type LotStore, type NewBid, PATCH_COLUMNS } from './LotStore.ts';

function buildSet(patch: LotPatch): { sql: string; values: SqlParam[] } {
  const parts: string[] = [];
  const values: SqlParam[] = [];
  for (const column of PATCH_COLUMNS) {
    if (column in patch) {
      parts.push(`${column} = ?`);
      values.push((patch[column] ?? null) as SqlParam);
    }
  }
  return { sql: parts.join(', '), values };
}

export class SqliteLotStore implements LotStore {
  readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  getLotSync(id: number): LotRow | undefined {
    return this.db.get<LotRow>('SELECT * FROM lots WHERE id = ?', id);
  }

  async getLot(id: number): Promise<LotRow | undefined> {
    return this.getLotSync(id);
  }

  async ownBestBid(lotId: number, bidderId: number): Promise<number | null> {
    const row = this.db.get<{ best: number | null }>(
      'SELECT MAX(amount_cents) AS best FROM bids WHERE lot_id = ? AND bidder_id = ? AND accepted = 1',
      lotId,
      bidderId,
    );
    return row?.best ?? null;
  }

  async standings(lotId: number): Promise<Standing[]> {
    return this.standingsSync(lotId);
  }

  standingsSync(lotId: number): Standing[] {
    const rows = this.db.all<{ bidder_id: number; best: number; first_id: number }>(
      `SELECT b.bidder_id, b.amount_cents AS best, MIN(b.id) AS first_id
         FROM bids b
         JOIN (SELECT bidder_id, MAX(amount_cents) AS best FROM bids WHERE lot_id = ? AND accepted = 1 GROUP BY bidder_id) m
           ON m.bidder_id = b.bidder_id AND m.best = b.amount_cents
        WHERE b.lot_id = ? AND b.accepted = 1
        GROUP BY b.bidder_id
        ORDER BY best DESC, first_id ASC`,
      lotId,
      lotId,
    );
    return rows.map((r) => ({ bidderId: r.bidder_id, bestCents: r.best, firstBidId: r.first_id }));
  }

  async commitAcceptedBid(lot: LotRow, patch: LotPatch, bid: NewBid): Promise<{ bidId: number; lot: LotRow }> {
    return this.db.transaction(() => {
      const set = buildSet(patch);
      const assignments = [set.sql, 'bid_count = bid_count + 1', 'version = version + 1'].filter(Boolean).join(', ');
      // Layer 2 of the race defence: the UPDATE only succeeds if nobody changed
      // the row since we read it. If it fails, the bid insert below never runs.
      const result = this.db.run(
        `UPDATE lots SET ${assignments} WHERE id = ? AND version = ?`,
        ...set.values,
        lot.id,
        lot.version,
      );
      if (result.changes !== 1) throw new VersionConflictError(lot.id);
      const inserted = this.db.run(
        'INSERT INTO bids (lot_id, bidder_id, amount_cents, placed_at, accepted) VALUES (?, ?, ?, ?, 1)',
        bid.lotId,
        bid.bidderId,
        bid.amountCents,
        bid.placedAt,
      );
      const updated: LotRow = { ...lot, ...patch, bid_count: lot.bid_count + 1, version: lot.version + 1 };
      return { bidId: inserted.lastId, lot: updated };
    });
  }

  async recordRejectedBid(bid: NewBid, reason: string): Promise<void> {
    this.db.run(
      'INSERT INTO bids (lot_id, bidder_id, amount_cents, placed_at, accepted, reason) VALUES (?, ?, ?, ?, 0, ?)',
      bid.lotId,
      bid.bidderId,
      bid.amountCents,
      bid.placedAt,
      reason,
    );
  }

  async updateLot(lot: LotRow, patch: LotPatch): Promise<LotRow> {
    const set = buildSet(patch);
    const assignments = [set.sql, 'version = version + 1'].filter(Boolean).join(', ');
    const result = this.db.run(
      `UPDATE lots SET ${assignments} WHERE id = ? AND version = ?`,
      ...set.values,
      lot.id,
      lot.version,
    );
    if (result.changes !== 1) throw new VersionConflictError(lot.id);
    return { ...lot, ...patch, version: lot.version + 1 };
  }

  // ---- queries used by the auction clock ----

  idsDueToOpen(now: number): number[] {
    return this.db
      .all<{ id: number }>("SELECT id FROM lots WHERE status = 'SCHEDULED' AND starts_at <= ?", now)
      .map((r) => r.id);
  }

  idsExpired(now: number): number[] {
    return this.db
      .all<{ id: number }>("SELECT id FROM lots WHERE status = 'ACTIVE' AND ends_at <= ?", now)
      .map((r) => r.id);
  }

  activeDutch(): LotRow[] {
    return this.db.all<LotRow>("SELECT * FROM lots WHERE status = 'ACTIVE' AND strategy = 'DUTCH' AND bid_count = 0");
  }
}
