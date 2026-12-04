import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { LIVE_FLOOR_TITLE } from '../db/seed.ts';
import { notFound } from '../domain/errors.ts';
import type { LotRow } from '../domain/types.ts';
import { runRaceLab } from '../engine/RaceLab.ts';
import { requireRole } from '../http/auth.ts';
import { labSchema, parse, parseId, showcaseSchema } from '../http/validation.ts';
import { audit } from '../services/audit.ts';

export function adminRoutes(ctx: AppContext) {
  return async (app: FastifyInstance) => {
    const { db, views } = ctx;
    app.addHook('preHandler', async (request) => {
      requireRole(request, 'ADMIN');
    });

    app.get('/admin/overview', async () => {
      const now = ctx.clock();
      const k = db.get<Record<string, number>>(
        `SELECT
           (SELECT COUNT(*) FROM users WHERE is_demo < 2) AS users,
           (SELECT COUNT(*) FROM users WHERE role = 'BIDDER' AND is_demo < 2) AS bidders,
           (SELECT COUNT(*) FROM users WHERE role = 'SELLER') AS sellers,
           (SELECT COUNT(*) FROM events) AS events,
           (SELECT COUNT(*) FROM lots WHERE status = 'ACTIVE') AS live_lots,
           (SELECT COUNT(*) FROM lots WHERE status = 'CLOSED') AS closed_lots,
           (SELECT COUNT(*) FROM bids WHERE accepted = 1) AS accepted_bids,
           (SELECT COUNT(*) FROM bids WHERE accepted = 0) AS rejected_bids,
           (SELECT COALESCE(SUM(final_cents), 0) FROM lots WHERE status = 'CLOSED' AND winner_id IS NOT NULL) AS raised,
           (SELECT COALESCE(SUM(amount_cents), 0) FROM bids WHERE accepted = 1) AS volume,
           (SELECT COUNT(*) FROM fraud_flags WHERE resolved = 0) AS open_flags`,
      )!;
      const busiest = db.get<LotRow>("SELECT * FROM lots WHERE status = 'ACTIVE' ORDER BY bid_count DESC, ends_at ASC LIMIT 1");
      const hourly = db.all<{ bucket: number; n: number }>(
        `SELECT (placed_at / 300000) AS bucket, COUNT(*) AS n FROM bids
          WHERE accepted = 1 AND placed_at > ? GROUP BY bucket ORDER BY bucket`,
        now - 60 * 60_000,
      );
      return {
        now,
        kpis: {
          users: k.users,
          bidders: k.bidders,
          sellers: k.sellers,
          events: k.events,
          liveLots: k.live_lots,
          closedLots: k.closed_lots,
          acceptedBids: k.accepted_bids,
          rejectedBids: k.rejected_bids,
          raisedCents: k.raised,
          volumeCents: k.volume,
          openFlags: k.open_flags,
          sockets: ctx.hub.size,
        },
        engine: { executor: ctx.executor.stats(), locks: ctx.locks.stats(), bids: ctx.engine.stats() },
        busiestLot: busiest ? views.lot(busiest, now) : null,
        bidsPerFiveMinutes: hourly.map((h) => ({ at: h.bucket * 300_000, count: h.n })),
      };
    });

    app.get<{ Querystring: { status?: string } }>('/admin/flags', async (request) => {
      const open = request.query.status !== 'all';
      const rows = db.all<{
        id: number;
        kind: string;
        detail: string;
        ts: number;
        resolved: number;
        user_id: number;
        username: string;
        display_name: string;
        trust_score: number;
        lot_id: number | null;
        lot_title: string | null;
      }>(
        `SELECT f.id, f.kind, f.detail, f.ts, f.resolved, f.user_id, u.username, u.display_name, u.trust_score,
                f.lot_id, l.title AS lot_title
           FROM fraud_flags f
           JOIN users u ON u.id = f.user_id
           LEFT JOIN lots l ON l.id = f.lot_id
          ${open ? 'WHERE f.resolved = 0' : ''}
          ORDER BY f.ts DESC LIMIT 100`,
      );
      return {
        flags: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          detail: r.detail,
          ts: r.ts,
          resolved: r.resolved === 1,
          user: { id: r.user_id, username: r.username, name: r.display_name, trustScore: r.trust_score },
          lot: r.lot_id ? { id: r.lot_id, title: r.lot_title } : null,
        })),
      };
    });

    app.post<{ Params: { id: string } }>('/admin/flags/:id/resolve', async (request) => {
      const id = parseId(request.params.id, 'Flag');
      const result = db.run('UPDATE fraud_flags SET resolved = 1, resolved_by = ? WHERE id = ? AND resolved = 0', request.user!.id, id);
      if (result.changes === 0) throw notFound('Open flag');
      audit(db, request.user!.id, 'FLAG_RESOLVED', `Resolved flag #${id}`, ctx.clock());
      return { resolved: true };
    });

    app.get<{ Querystring: { limit?: string } }>('/admin/audit', async (request) => {
      const limit = Math.min(Math.max(Number(request.query.limit) || 60, 1), 200);
      const rows = db.all<{ id: number; ts: number; action: string; detail: string; name: string | null }>(
        `SELECT a.id, a.ts, a.action, a.detail, u.display_name AS name
           FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
          ORDER BY a.id DESC LIMIT ?`,
        limit,
      );
      return { entries: rows };
    });

    /** People who signed up themselves, newest first (not the seeded demo accounts or bots). */
    app.get('/admin/people', async () => ({
      people: db.all<{ id: number; username: string; name: string; role: string }>(
        'SELECT id, username, display_name AS name, role FROM users WHERE is_demo = 0 ORDER BY id DESC LIMIT 50',
      ),
    }));

    /** Display names appear in huge letters on the projector, so an admin can replace one on every screen at once. */
    app.post<{ Params: { id: string } }>('/admin/people/:id/hide-name', async (request) => {
      const id = parseId(request.params.id, 'Person');
      const name = `Guest ${id}`;
      if (db.run('UPDATE users SET display_name = ? WHERE id = ? AND is_demo = 0', name, id).changes === 0) throw notFound('Person');
      views.forgetName(id);
      audit(db, request.user!.id, 'NAME_HIDDEN', `Replaced a display name with "${name}"`, ctx.clock());
      ctx.hub.broadcast(['global'], 'REFRESH', {});
      return { name };
    });

    app.post('/admin/lab', async (request) => {
      const body = parse(labSchema, request.body);
      const report = await runRaceLab(body);
      const naive = report.results.find((r) => r.mode === 'NAIVE');
      audit(
        db,
        request.user!.id,
        'LAB_RUN',
        `Concurrency lab: ${report.bidders * report.bidsPerBidder} simultaneous bids; naive engine lost ${naive?.lostUpdates ?? 0} updates`,
        ctx.clock(),
      );
      return report;
    });

    app.post('/admin/analyze', async (request) => {
      const raised = ctx.fraud.analyze();
      audit(db, request.user!.id, 'ANALYSIS_RUN', `Fraud analysis raised ${raised} new flag(s)`, ctx.clock());
      return { raised };
    });

    /** One click before a presentation: a fresh, short English lot on the live floor. */
    app.post('/admin/showcase', async (request, reply) => {
      const body = parse(showcaseSchema, request.body);
      const floor = db.get<{ id: number }>('SELECT id FROM events WHERE is_practice = 1');
      const eventId =
        floor?.id ??
        ctx.lots.createEvent(request.user!.id, {
          title: LIVE_FLOOR_TITLE,
          cause: 'A practice floor with simulated bidders. No real money changes hands.',
          goalCents: 100_000,
          accent: 'gold',
          practice: true,
        }).id;
      const startingCents = body.startingCents ?? 500;
      const lot = ctx.lots.createLot({
        eventId,
        sellerId: request.user!.id,
        title: body.title ?? 'Showcase lot: live room auction',
        description: 'A short live auction for the room. Scan the code on screen, sign in as a bidder and outbid each other.',
        category: 'Experience',
        strategy: 'ENGLISH',
        startingCents,
        minIncrementCents: Math.max(50, Math.round(startingCents / 10 / 50) * 50),
        durationMs: (body.durationSeconds ?? 90) * 1_000,
        showcase: true,
      });
      audit(db, request.user!.id, 'SHOWCASE_CREATED', `Showcase lot #${lot.id} for ${body.durationSeconds ?? 90}s`, ctx.clock());
      return reply.status(201).send({ lot: views.lot(lot, ctx.clock()) });
    });
  };
}
