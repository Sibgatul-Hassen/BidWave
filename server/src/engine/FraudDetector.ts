import type { Database } from '../db/database.ts';
import type { EngineConfig } from '../config.ts';

export type FlagKind = 'VELOCITY' | 'SELF_BID' | 'SHILL_SELLER' | 'SHILL_PAIR';

/** The narrow interface the bid engine uses, so engine tests can run without a database. */
export interface FraudGuard {
  /** Returns false (and flags the bidder) when they are bidding implausibly fast on one lot. */
  checkVelocity(bidderId: number, lotId: number, now: number): boolean;
  flagSelfBid(bidderId: number, lotId: number): void;
}

const PENALTY: Record<FlagKind, number> = { VELOCITY: 5, SELF_BID: 10, SHILL_SELLER: 20, SHILL_PAIR: 20 };

/**
 * Real, explainable fraud heuristics (not decoration):
 *
 * 1. VELOCITY: more than N bid attempts by one bidder on one lot inside a
 *    short sliding window. The extra bids are throttled and the bidder flagged.
 * 2. SELF_BID: a seller trying to bid on their own lot. Always blocked.
 * 3. SHILL_SELLER: an account that has bid on 3 or more of one seller's closed
 *    lots, has never won anything, and places at least 80% of its bids with
 *    that seller. It pushes prices up for one seller without ever buying.
 * 4. SHILL_PAIR: two accounts that keep outbidding *each other*: at least
 *    6 back-and-forth exchanges spread over 3 or more lots, while neither ever
 *    wins. That is the classic "two friends bidding a price up" pattern.
 */
export class FraudDetector implements FraudGuard {
  readonly #db: Database;
  readonly #config: EngineConfig;
  readonly #clock: () => number;
  readonly #attempts = new Map<string, number[]>();
  #sweepCounter = 0;
  onFlag: ((flag: { userId: number; lotId: number | null; kind: FlagKind; detail: string }) => void) | null = null;

  constructor(db: Database, config: EngineConfig, clock: () => number = Date.now) {
    this.#db = db;
    this.#config = config;
    this.#clock = clock;
  }

  checkVelocity(bidderId: number, lotId: number, now: number): boolean {
    const key = `${bidderId}:${lotId}`;
    const windowStart = now - this.#config.velocityWindowMs;
    const recent = (this.#attempts.get(key) ?? []).filter((t) => t > windowStart);
    recent.push(now);
    this.#attempts.set(key, recent);
    if (++this.#sweepCounter % 500 === 0) this.#sweep(windowStart);

    if (recent.length > this.#config.velocityMaxAttempts) {
      this.raise(
        bidderId,
        lotId,
        'VELOCITY',
        `${recent.length} bid attempts within ${Math.round(this.#config.velocityWindowMs / 1000)}s on one lot.`,
      );
      return false;
    }
    return true;
  }

  flagSelfBid(bidderId: number, lotId: number): void {
    this.raise(bidderId, lotId, 'SELF_BID', 'Seller attempted to bid on their own lot.');
  }

  #sweep(windowStart: number): void {
    for (const [key, times] of this.#attempts) {
      if (times.every((t) => t <= windowStart)) this.#attempts.delete(key);
    }
  }

  /** Record a flag unless the same open flag was raised in the last 10 minutes. */
  raise(userId: number, lotId: number | null, kind: FlagKind, detail: string): boolean {
    const now = this.#clock();
    const duplicate = this.#db.get<{ id: number }>(
      `SELECT id FROM fraud_flags
        WHERE user_id = ? AND kind = ? AND resolved = 0 AND ts > ?
          AND ((lot_id IS NULL AND ? IS NULL) OR lot_id = ?)`,
      userId,
      kind,
      now - 10 * 60_000,
      lotId,
      lotId,
    );
    if (duplicate) return false;
    this.#db.transaction(() => {
      this.#db.run(
        'INSERT INTO fraud_flags (user_id, lot_id, kind, detail, ts) VALUES (?, ?, ?, ?, ?)',
        userId,
        lotId,
        kind,
        detail,
        now,
      );
      this.#db.run('UPDATE users SET trust_score = MAX(0, trust_score - ?) WHERE id = ?', PENALTY[kind], userId);
      this.#db.run(
        'INSERT INTO audit_log (user_id, action, detail, ts) VALUES (?, ?, ?, ?)',
        userId,
        'FLAG_RAISED',
        `${kind}: ${detail}`,
        now,
      );
    });
    this.onFlag?.({ userId, lotId, kind, detail });
    return true;
  }

  /** Run the shill heuristics. Called whenever a lot closes and from the admin panel. */
  analyze(): number {
    let raised = 0;
    const permanent = (kind: FlagKind, userId: number) =>
      this.#db.get<{ id: number }>('SELECT id FROM fraud_flags WHERE user_id = ? AND kind = ?', userId, kind);

    const sellerShills = this.#db.all<{ bidder_id: number; seller_id: number; seller_lots: number; share: number }>(
      `WITH per_seller AS (
         SELECT b.bidder_id, l.seller_id,
                COUNT(DISTINCT CASE WHEN l.status = 'CLOSED' THEN l.id END) AS seller_lots,
                COUNT(*) AS seller_bids
           FROM bids b JOIN lots l ON l.id = b.lot_id
          WHERE b.accepted = 1
          GROUP BY b.bidder_id, l.seller_id
       ), totals AS (
         SELECT bidder_id, COUNT(*) AS total FROM bids WHERE accepted = 1 GROUP BY bidder_id
       )
       SELECT p.bidder_id, p.seller_id, p.seller_lots, (p.seller_bids * 1.0 / t.total) AS share
         FROM per_seller p
         JOIN totals t ON t.bidder_id = p.bidder_id
         JOIN users u ON u.id = p.bidder_id
        WHERE u.is_demo < 2
          AND p.seller_lots >= 3
          AND (p.seller_bids * 1.0 / t.total) >= 0.8
          AND NOT EXISTS (SELECT 1 FROM lots w WHERE w.winner_id = p.bidder_id)`,
    );
    for (const s of sellerShills) {
      if (permanent('SHILL_SELLER', s.bidder_id)) continue;
      const seller = this.#db.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', s.seller_id);
      const detail = `Bid on ${s.seller_lots} closed lots from ${seller?.display_name ?? 'one seller'} (${Math.round(
        s.share * 100,
      )}% of all their bids) and never won.`;
      if (this.raise(s.bidder_id, null, 'SHILL_SELLER', detail)) raised++;
    }

    const pairs = this.#db.all<{ a: number; b: number; lots: number; exchanges: number }>(
      `WITH seq AS (
         SELECT lot_id, bidder_id,
                LAG(bidder_id) OVER (PARTITION BY lot_id ORDER BY id) AS prev
           FROM bids WHERE accepted = 1
       )
       SELECT MIN(bidder_id, prev) AS a, MAX(bidder_id, prev) AS b,
              COUNT(DISTINCT lot_id) AS lots, COUNT(*) AS exchanges
         FROM seq
        WHERE prev IS NOT NULL AND prev <> bidder_id
        GROUP BY a, b
       HAVING lots >= 3 AND exchanges >= 6`,
    );
    for (const p of pairs) {
      const humans = this.#db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM users WHERE id IN (?, ?) AND is_demo < 2',
        p.a,
        p.b,
      );
      if ((humans?.n ?? 0) < 2) continue;
      const wins = this.#db.get<{ n: number }>('SELECT COUNT(*) AS n FROM lots WHERE winner_id IN (?, ?)', p.a, p.b);
      if ((wins?.n ?? 0) > 0) continue;
      const names = this.#db.all<{ id: number; display_name: string }>(
        'SELECT id, display_name FROM users WHERE id IN (?, ?)',
        p.a,
        p.b,
      );
      const nameOf = (id: number) => names.find((n) => n.id === id)?.display_name ?? `#${id}`;
      for (const [me, other] of [
        [p.a, p.b],
        [p.b, p.a],
      ] as const) {
        if (permanent('SHILL_PAIR', me)) continue;
        const detail = `Traded ${p.exchanges} back-and-forth bids with ${nameOf(other)} across ${p.lots} lots; neither has ever won.`;
        if (this.raise(me, null, 'SHILL_PAIR', detail)) raised++;
      }
    }
    return raised;
  }
}
