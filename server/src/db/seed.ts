import { randomInt } from 'node:crypto';
import { hashPassword, unusableHash } from '../auth/password.ts';
import type { Role, StrategyType } from '../domain/types.ts';
import { CATALOG } from './catalog.ts';
import type { Database } from './database.ts';
import { LIVE_FLOOR_TITLE } from './schema.ts';

export { LIVE_FLOOR_TITLE };

/** Every seeded human demo account uses this obviously fake password (documented in the README). */
export const DEMO_PASSWORD = 'bidwave-demo';

const MIN = 60_000;

/**
 * Seeds a fresh database with demo users, three fundraising events, live and
 * closed lots with realistic bid history, and a deliberate shill-bidding
 * pattern so the admin fraud panel has something real to show.
 */
export async function seedIfEmpty(db: Database, now = Date.now()): Promise<boolean> {
  const existing = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM users');
  if ((existing?.n ?? 0) > 0) return false;

  const ids = new Map<string, number>();
  const humans: [string, string, Role][] = [
    ['admin', 'Harbor Admin', 'ADMIN'],
    ['atelier', 'Tidewater Atelier', 'SELLER'],
    ['civic', 'Riverside Youth Club', 'SELLER'],
    ['ava', 'Ava R.', 'BIDDER'],
    ['noah', 'Noah K.', 'BIDDER'],
    ['mira', 'Mira S.', 'BIDDER'],
    ['leo', 'Leo T.', 'BIDDER'],
    ['owl', 'Night Owl', 'BIDDER'],
    ['quill', 'Quill', 'BIDDER'],
    ['vesper', 'Vesper', 'BIDDER'],
  ];
  const hashes = await Promise.all(humans.map(() => hashPassword(DEMO_PASSWORD)));
  const bots = ['Coral', 'Reef', 'Kelp', 'Drift', 'Marlin'];

  db.transaction(() => {
    humans.forEach(([username, displayName, role], i) => {
      const { lastId } = db.run(
        'INSERT INTO users (username, display_name, password_hash, role, is_demo, created_at) VALUES (?, ?, ?, ?, 1, ?)',
        username,
        displayName,
        hashes[i]!,
        role,
        now - 30 * 24 * 60 * MIN,
      );
      ids.set(username, lastId);
    });
    for (const name of bots) {
      const { lastId } = db.run(
        "INSERT INTO users (username, display_name, password_hash, role, is_demo, created_at) VALUES (?, ?, ?, 'BIDDER', 2, ?)",
        `bot-${name.toLowerCase()}`,
        `${name} · bot`,
        unusableHash(),
        now - 30 * 24 * 60 * MIN,
      );
      ids.set(name.toLowerCase(), lastId);
    }

    const id = (username: string) => ids.get(username)!;
    const event = (owner: string, title: string, cause: string, description: string, goalCents: number, accent: string) =>
      db.run(
        'INSERT INTO events (owner_id, title, cause, description, goal_cents, accent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id(owner),
        title,
        cause,
        description,
        goalCents,
        accent,
        now - 7 * 24 * 60 * MIN,
      ).lastId;

    interface LotSpec {
      eventId: number;
      seller: string;
      item: string;
      strategy?: StrategyType;
      startMin: number;
      endMin: number;
      increment?: number;
      starting?: number;
      dutch?: { floor: number; drop: number; intervalMs: number };
    }
    const lot = (spec: LotSpec) => {
      const item = CATALOG.find((c) => c.title === spec.item);
      if (!item) throw new Error(`catalog item missing: ${spec.item}`);
      const starting = spec.starting ?? item.startingCents;
      const startsAt = now + spec.startMin * MIN;
      const endsAt = now + spec.endMin * MIN;
      const status = startsAt > now ? 'SCHEDULED' : endsAt <= now ? 'CLOSED' : 'ACTIVE';
      return db.run(
        `INSERT INTO lots (event_id, seller_id, title, description, category, art_seed, strategy, starting_cents,
                           min_increment_cents, current_cents, floor_cents, drop_cents, drop_interval_ms,
                           starts_at, ends_at, original_ends_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        spec.eventId,
        id(spec.seller),
        item.title,
        item.description,
        item.category,
        randomInt(1, 2_000_000_000),
        spec.strategy ?? 'ENGLISH',
        starting,
        spec.increment ?? 500,
        starting,
        spec.dutch?.floor ?? 0,
        spec.dutch?.drop ?? 0,
        spec.dutch?.intervalMs ?? 0,
        startsAt,
        endsAt,
        endsAt,
        status,
        startsAt,
      ).lastId;
    };

    /** Replay a bid history onto a lot: [bidder, cents, minutesAgo]. */
    const history = (lotId: number, bids: [string, number, number][], opts: { close?: boolean; sealed?: boolean } = {}) => {
      let leader: { bidder: number; cents: number } | null = null;
      for (const [username, cents, minutesAgo] of bids) {
        db.run(
          'INSERT INTO bids (lot_id, bidder_id, amount_cents, placed_at, accepted) VALUES (?, ?, ?, ?, 1)',
          lotId,
          id(username),
          cents,
          now - minutesAgo * MIN,
        );
        if (!leader || cents > leader.cents) leader = { bidder: id(username), cents };
      }
      if (!leader) return;
      if (opts.close) {
        db.run(
          `UPDATE lots SET current_cents = ?, current_bidder_id = ?, bid_count = ?, status = 'CLOSED',
                           winner_id = ?, final_cents = ? WHERE id = ?`,
          leader.cents,
          leader.bidder,
          bids.length,
          leader.bidder,
          leader.cents,
          lotId,
        );
      } else {
        db.run(
          'UPDATE lots SET current_cents = ?, current_bidder_id = ?, bid_count = ? WHERE id = ?',
          leader.cents,
          leader.bidder,
          bids.length,
          lotId,
        );
      }
    };

    // ---- Event 1: a youth club's charity night -----------------------------
    const lanterns = event(
      'civic',
      'Lanterns for Learning',
      'Solar study lamps for students in off-grid schools',
      'Every lot tonight funds solar lamps, so students can keep studying after dark. One lamp lasts about five years.',
      250_000,
      'flare',
    );
    history(lot({ eventId: lanterns, seller: 'civic', item: 'Sunrise Kayak Tour for Two', startMin: -30, endMin: 18 }), [
      ['ava', 12_000, 25],
      ['noah', 13_000, 20],
      ['ava', 14_000, 12],
      ['mira', 15_500, 5],
    ]);
    history(lot({ eventId: lanterns, seller: 'civic', item: 'Hand-bound Field Journal Set', startMin: -20, endMin: 9, increment: 250 }), [
      ['leo', 4_500, 15],
      ['mira', 5_000, 8],
      ['leo', 5_500, 3],
    ]);
    lot({
      eventId: lanterns,
      seller: 'civic',
      item: 'Signed Club Match Jersey',
      strategy: 'DUTCH',
      startMin: -2,
      endMin: 15,
      dutch: { floor: 9_000, drop: 1_000, intervalMs: 20_000 },
    });
    history(
      lot({ eventId: lanterns, seller: 'civic', item: 'Weekend Cabin Retreat', strategy: 'SEALED', startMin: -40, endMin: 40, increment: 1_000 }),
      [
        ['noah', 26_000, 30],
        ['ava', 31_000, 20],
        ['leo', 28_000, 10],
      ],
      { sealed: true },
    );
    lot({ eventId: lanterns, seller: 'civic', item: 'Robotics Workshop Seats', startMin: 6, endMin: 30 });
    // Closed lots, including a deliberate shill pattern (owl; quill and vesper) for the fraud panel.
    history(
      lot({ eventId: lanterns, seller: 'civic', item: 'Vintage Rangefinder Camera', startMin: -180, endMin: -120 }),
      [
        ['owl', 9_000, 170],
        ['quill', 9_500, 165],
        ['vesper', 10_000, 160],
        ['quill', 10_500, 150],
        ['vesper', 11_000, 140],
        ['ava', 12_500, 125],
      ],
      { close: true },
    );
    history(
      lot({ eventId: lanterns, seller: 'civic', item: 'Rooftop Telescope Night', startMin: -150, endMin: -90, increment: 250 }),
      [
        ['quill', 6_000, 140],
        ['vesper', 6_250, 130],
        ['owl', 6_500, 120],
        ['quill', 6_750, 110],
        ['vesper', 7_000, 100],
        ['noah', 8_000, 95],
      ],
      { close: true },
    );
    history(
      lot({ eventId: lanterns, seller: 'civic', item: 'Bakery Box Subscription', startMin: -120, endMin: -60, increment: 250 }),
      [
        ['vesper', 5_000, 110],
        ['quill', 5_250, 100],
        ['owl', 5_500, 90],
        ['vesper', 5_750, 80],
        ['quill', 6_000, 70],
        ['mira', 6_500, 65],
      ],
      { close: true },
    );

    // ---- Event 2: a makers' market -----------------------------------------
    const market = event(
      'atelier',
      "Makers' Night Market",
      'Studio grants for emerging local makers',
      'Proceeds become small studio grants for first-year makers: kiln time, bench space and materials.',
      150_000,
      'mint',
    );
    history(lot({ eventId: market, seller: 'atelier', item: 'Ceramic Moon Vase', startMin: -25, endMin: 12, increment: 250 }), [
      ['mira', 7_500, 22],
      ['leo', 8_000, 18],
      ['mira', 8_500, 11],
      ['ava', 9_250, 4],
    ]);
    history(lot({ eventId: market, seller: 'atelier', item: 'Risograph Print Series', startMin: -10, endMin: 25, increment: 250 }), [
      ['noah', 6_500, 6],
    ]);
    history(lot({ eventId: market, seller: 'atelier', item: 'Walnut Desk Organizer', startMin: -30, endMin: 4, increment: 250 }), [
      ['leo', 5_500, 26],
      ['ava', 6_000, 20],
      ['leo', 6_500, 14],
      ['noah', 7_000, 7],
      ['leo', 7_500, 2],
    ]);
    history(
      lot({ eventId: market, seller: 'atelier', item: 'Commissioned Portrait', strategy: 'SEALED', startMin: -15, endMin: 33, increment: 1_000 }),
      [
        ['mira', 22_000, 12],
        ['leo', 21_000, 5],
      ],
      { sealed: true },
    );
    history(
      lot({ eventId: market, seller: 'atelier', item: 'Linen Tote Collection', startMin: -240, endMin: -180, increment: 250 }),
      [
        ['ava', 3_500, 230],
        ['leo', 4_000, 215],
        ['ava', 4_500, 200],
      ],
      { close: true },
    );

    // ---- Event 3: the always-on practice floor -----------------------------
    const floor = event(
      'admin',
      LIVE_FLOOR_TITLE,
      'A practice floor with simulated bidders. No real money changes hands.',
      'Try every auction format here. Clearly labelled demo bots keep the floor moving, and new lots appear automatically.',
      100_000,
      'gold',
    );
    db.run('UPDATE events SET is_practice = 1 WHERE id = ?', floor);
    history(lot({ eventId: floor, seller: 'admin', item: 'Studio Monitor Headphones', startMin: -5, endMin: 5 }), [
      ['coral', 11_000, 4],
      ['reef', 11_500, 2],
    ]);
    history(lot({ eventId: floor, seller: 'admin', item: 'Espresso Masterclass', startMin: -2, endMin: 11, increment: 250 }), [
      ['kelp', 4_000, 1],
    ]);
    lot({
      eventId: floor,
      seller: 'admin',
      item: 'Mechanical Keyboard Kit',
      strategy: 'DUTCH',
      starting: 42_000,
      startMin: 0,
      endMin: 12,
      dutch: { floor: 14_000, drop: 2_000, intervalMs: 15_000 },
    });
  });
  return true;
}
