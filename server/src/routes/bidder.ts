import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { notFound } from '../domain/errors.ts';
import type { LotRow } from '../domain/types.ts';
import { requireRole, requireUser } from '../http/auth.ts';
import { bidSchema, parse, parseId } from '../http/validation.ts';

export function bidderRoutes(ctx: AppContext) {
  return async (app: FastifyInstance) => {
    const { db, views } = ctx;

    /** Place a bid. Accepted: 200. Rejected by the rules: 409 with the reason and the new minimum. */
    app.post<{ Params: { id: string } }>('/lots/:id/bids', async (request, reply) => {
      const user = requireRole(request, 'BIDDER');
      const lotId = parseId(request.params.id, 'Lot');
      const { amountCents } = parse(bidSchema, request.body);
      const result = await ctx.engine.placeBid(lotId, user.id, amountCents);
      const now = ctx.clock();
      if (result.status === 'ACCEPTED') {
        return { status: 'ACCEPTED', amountCents: result.amountCents, extended: result.extended, lot: views.lot(result.lot, now) };
      }
      if (result.code === 'NOT_FOUND') throw notFound('Lot');
      return reply.status(409).send({
        status: 'REJECTED',
        code: result.code,
        message: result.message,
        minNextCents: result.minNextCents ?? null,
        lot: result.lot ? views.lot(result.lot, now) : null,
      });
    });

    app.put<{ Params: { id: string } }>('/lots/:id/watch', async (request) => {
      const user = requireUser(request);
      const lotId = parseId(request.params.id, 'Lot');
      if (!ctx.store.getLotSync(lotId)) throw notFound('Lot');
      db.run('INSERT OR IGNORE INTO watchlist (user_id, lot_id, created_at) VALUES (?, ?, ?)', user.id, lotId, ctx.clock());
      return { watching: true };
    });

    app.delete<{ Params: { id: string } }>('/lots/:id/watch', async (request) => {
      const user = requireUser(request);
      const lotId = parseId(request.params.id, 'Lot');
      db.run('DELETE FROM watchlist WHERE user_id = ? AND lot_id = ?', user.id, lotId);
      return { watching: false };
    });

    /** A bidder's personal dashboard: leading, outbid, won, watching, sealed bids and recent activity. */
    app.get('/me/overview', async (request) => {
      const user = requireUser(request);
      const now = ctx.clock();
      const touched = db.all<LotRow & { my_best: number }>(
        `SELECT l.*, MAX(b.amount_cents) AS my_best
           FROM lots l JOIN bids b ON b.lot_id = l.id
          WHERE b.bidder_id = ? AND b.accepted = 1
          GROUP BY l.id
          ORDER BY l.ends_at DESC`,
        user.id,
      );
      const leading = [];
      const outbid = [];
      const won = [];
      const sealed = [];
      for (const row of touched) {
        const lot = views.lot(row, now);
        if (row.status === 'CLOSED') {
          if (row.winner_id === user.id) won.push({ ...lot, myBestCents: row.my_best });
          continue;
        }
        if (row.strategy === 'SEALED') sealed.push({ ...lot, myBestCents: row.my_best });
        else if (row.current_bidder_id === user.id) leading.push({ ...lot, myBestCents: row.my_best });
        else outbid.push({ ...lot, myBestCents: row.my_best });
      }
      const watching = db
        .all<LotRow>(
          'SELECT l.* FROM lots l JOIN watchlist w ON w.lot_id = l.id WHERE w.user_id = ? ORDER BY l.ends_at ASC',
          user.id,
        )
        .map((row) => views.lot(row, now));
      const recentBids = db
        .all<{ id: number; lot_id: number; title: string; amount_cents: number; placed_at: number; accepted: number; reason: string | null }>(
          `SELECT b.id, b.lot_id, l.title, b.amount_cents, b.placed_at, b.accepted, b.reason
             FROM bids b JOIN lots l ON l.id = b.lot_id
            WHERE b.bidder_id = ? ORDER BY b.id DESC LIMIT 25`,
          user.id,
        )
        .map((b) => ({
          id: b.id,
          lotId: b.lot_id,
          lotTitle: b.title,
          amountCents: b.amount_cents,
          placedAt: b.placed_at,
          accepted: b.accepted === 1,
          reason: b.reason,
        }));
      return { now, user, leading, outbid, won, sealed, watching, recentBids };
    });
  };
}
