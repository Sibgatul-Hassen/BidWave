import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { notFound } from '../domain/errors.ts';
import { getCurrency } from '../domain/money.ts';
import { STRATEGIES, type EventRow, type LotRow } from '../domain/types.ts';
import { isLocalRequest, lanAddress } from '../http/network.ts';
import { CATEGORIES, parseId } from '../http/validation.ts';
import { strategyFor } from '../strategies/index.ts';

const LOT_ORDER = `ORDER BY CASE status WHEN 'ACTIVE' THEN 0 WHEN 'SCHEDULED' THEN 1 ELSE 2 END,
                          CASE WHEN status = 'CLOSED' THEN -ends_at ELSE ends_at END`;

export function publicRoutes(ctx: AppContext) {
  return async (app: FastifyInstance) => {
    const { db, views } = ctx;

    app.get('/health', async () => ({ ok: true, now: ctx.clock() }));

    app.get('/meta', async (request) => ({
      now: ctx.clock(),
      currency: getCurrency(),
      demoMode: ctx.config.demoMode,
      // Only told to a browser on this computer: whether the demo admin works here, and the address for QR codes.
      demoAdmin: isLocalRequest(request) && !ctx.config.adminPassword,
      lanHost: isLocalRequest(request) ? await lanAddress() : null,
      categories: CATEGORIES,
      antiSnipe: { windowMs: ctx.config.engine.antiSnipeWindowMs, extensionMs: ctx.config.engine.antiSnipeExtensionMs },
      strategies: STRATEGIES.map((type) => {
        const s = strategyFor(type);
        return { type, label: s.label, summary: s.summary };
      }),
    }));

    app.get('/events', async () => {
      const rows = db.all<EventRow>('SELECT * FROM events ORDER BY id');
      const events = rows.map((r) => views.event(r)).sort((a, b) => b.liveCount - a.liveCount || a.id - b.id);
      return { now: ctx.clock(), events };
    });

    app.get<{ Params: { id: string } }>('/events/:id', async (request) => {
      const id = parseId(request.params.id, 'Event');
      const row = db.get<EventRow>('SELECT * FROM events WHERE id = ?', id);
      if (!row) throw notFound('Event');
      const now = ctx.clock();
      const lots = db.all<LotRow>(`SELECT * FROM lots WHERE event_id = ? ${LOT_ORDER}`, id).map((l) => views.lot(l, now));
      return { now, event: views.event(row), lots, activity: views.activity(12, id) };
    });

    app.get<{ Querystring: { status?: string; eventId?: string } }>('/lots', async (request) => {
      const now = ctx.clock();
      const status = request.query.status ?? 'live';
      const where: string[] = [];
      const params: number[] = [];
      if (status === 'live') where.push("status = 'ACTIVE'");
      else if (status === 'upcoming') where.push("status = 'SCHEDULED'");
      else if (status === 'closed') where.push("status = 'CLOSED'");
      if (request.query.eventId) {
        where.push('event_id = ?');
        params.push(parseId(request.query.eventId, 'Event'));
      }
      const sql = `SELECT * FROM lots ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ${LOT_ORDER} LIMIT 200`;
      return { now, lots: db.all<LotRow>(sql, ...params).map((l) => views.lot(l, now)) };
    });

    app.get<{ Params: { id: string } }>('/lots/:id', async (request) => {
      const id = parseId(request.params.id, 'Lot');
      const row = ctx.store.getLotSync(id);
      if (!row) throw notFound('Lot');
      const now = ctx.clock();
      const event = db.get<EventRow>('SELECT * FROM events WHERE id = ?', row.event_id)!;
      let viewer = null;
      if (request.user) {
        const watching = !!db.get('SELECT 1 AS w FROM watchlist WHERE user_id = ? AND lot_id = ?', request.user.id, id);
        const mine = db.get<{ best: number | null }>(
          'SELECT MAX(amount_cents) AS best FROM bids WHERE lot_id = ? AND bidder_id = ? AND accepted = 1',
          id,
          request.user.id,
        );
        viewer = { watching, myBestCents: mine?.best ?? null, isSeller: row.seller_id === request.user.id };
      }
      return {
        now,
        lot: views.lot(row, now),
        event: views.event(event),
        leaderboard: views.standings(row),
        recentBids: views.recentBids(row),
        viewer,
      };
    });

    /** Everything the landing page's live collage needs, in one call. */
    app.get('/stats/live', async () => {
      const now = ctx.clock();
      const hourAgo = now - 60 * 60_000;
      const counts = db.get<{ live: number; total_bids: number; bids_hour: number; bidders_hour: number }>(
        `SELECT
           (SELECT COUNT(*) FROM lots WHERE status = 'ACTIVE') AS live,
           (SELECT COUNT(*) FROM bids WHERE accepted = 1) AS total_bids,
           (SELECT COUNT(*) FROM bids WHERE accepted = 1 AND placed_at > ?) AS bids_hour,
           (SELECT COUNT(DISTINCT bidder_id) FROM bids WHERE placed_at > ?) AS bidders_hour`,
        hourAgo,
        hourAgo,
      )!;
      const events = db.all<EventRow>('SELECT * FROM events ORDER BY id').map((e) => views.event(e));
      const featured = db
        .all<LotRow>(
          `SELECT * FROM lots WHERE status = 'ACTIVE'
            ORDER BY (bid_count > 0) DESC, ends_at ASC LIMIT 8`,
        )
        .map((l) => views.lot(l, now));
      return {
        now,
        liveLots: counts.live,
        totalBids: counts.total_bids,
        bidsLastHour: counts.bids_hour,
        activeBiddersHour: counts.bidders_hour,
        // Practice-floor play money (demo bots) is never presented as money raised for causes.
        raisedCents: events.filter((e) => !e.practice).reduce((sum, e) => sum + e.raisedCents, 0),
        inPlayCents: events.filter((e) => !e.practice).reduce((sum, e) => sum + e.inPlayCents, 0),
        featured,
        activity: views.activity(14),
        events,
        engine: {
          conflicts: ctx.engine.stats().conflicts,
          accepted: ctx.engine.stats().accepted,
          extensions: ctx.engine.stats().extensions,
          lockAcquisitions: ctx.locks.stats().acquisitions,
          contended: ctx.locks.stats().contended,
          workers: ctx.executor.concurrency,
        },
      };
    });

    app.get('/leaderboard', async () => {
      const bidders = db.all<{ name: string; wins: number; total: number; bids: number }>(
        `SELECT u.display_name AS name,
                (SELECT COUNT(*) FROM lots w WHERE w.winner_id = u.id) AS wins,
                (SELECT COALESCE(SUM(final_cents), 0) FROM lots w WHERE w.winner_id = u.id) AS total,
                (SELECT COUNT(*) FROM bids b WHERE b.bidder_id = u.id AND b.accepted = 1) AS bids
           FROM users u
          WHERE u.role = 'BIDDER' AND u.is_demo < 2
          ORDER BY wins DESC, total DESC, bids DESC
          LIMIT 10`,
      );
      return { bidders: bidders.map((b) => ({ name: b.name, wins: b.wins, totalCents: b.total, bids: b.bids })) };
    });
  };
}
