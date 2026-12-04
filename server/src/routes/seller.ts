import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.ts';
import { AppError, forbidden, notFound } from '../domain/errors.ts';
import type { ChangeResult } from '../engine/BidEngine.ts';
import type { EventRow, LotRow } from '../domain/types.ts';
import { requireRole, type AuthUser } from '../http/auth.ts';
import { createEventSchema, createLotSchema, editLotSchema, parse, parseId } from '../http/validation.ts';

export function sellerRoutes(ctx: AppContext) {
  return async (app: FastifyInstance) => {
    const { db, views } = ctx;

    app.get('/seller/overview', async (request) => {
      const user = requireRole(request, 'SELLER', 'ADMIN');
      const now = ctx.clock();
      const events = db.all<EventRow>('SELECT * FROM events WHERE owner_id = ? ORDER BY id DESC', user.id).map((row) => ({
        event: views.event(row),
        lots: db
          .all<LotRow>(
            `SELECT * FROM lots WHERE event_id = ?
              ORDER BY CASE status WHEN 'ACTIVE' THEN 0 WHEN 'SCHEDULED' THEN 1 ELSE 2 END, ends_at`,
            row.id,
          )
          .map((l) => views.lot(l, now)),
      }));
      return { now, events };
    });

    app.post('/events', async (request, reply) => {
      const user = requireRole(request, 'SELLER', 'ADMIN');
      const body = parse(createEventSchema, request.body);
      const row = ctx.lots.createEvent(user.id, body);
      return reply.status(201).send({ event: views.event(row) });
    });

    app.post<{ Params: { id: string } }>('/events/:id/lots', async (request, reply) => {
      const user = requireRole(request, 'SELLER', 'ADMIN');
      const eventId = parseId(request.params.id, 'Event');
      const event = db.get<EventRow>('SELECT * FROM events WHERE id = ?', eventId);
      if (!event) throw notFound('Event');
      if (event.owner_id !== user.id && user.role !== 'ADMIN') throw forbidden('You can only add lots to your own events.');
      const body = parse(createLotSchema, request.body);
      const lot = ctx.lots.createLot({
        eventId,
        sellerId: event.owner_id,
        title: body.title,
        description: body.description,
        category: body.category,
        strategy: body.strategy,
        startingCents: body.startingCents,
        minIncrementCents: body.minIncrementCents,
        durationMs: Math.round(body.durationMinutes * 60_000),
        startsInMs: Math.round(body.startsInMinutes * 60_000),
        floorCents: body.floorCents,
        dropCents: body.dropCents,
        dropIntervalMs: body.dropIntervalSeconds ? body.dropIntervalSeconds * 1_000 : undefined,
      });
      return reply.status(201).send({ lot: views.lot(lot, ctx.clock()) });
    });

    const ownLotId = (raw: string, user: AuthUser): number => {
      const id = parseId(raw, 'Lot');
      const lot = ctx.store.getLotSync(id);
      if (!lot) throw notFound('Lot');
      if (lot.seller_id !== user.id && user.role !== 'ADMIN') throw forbidden('You can only change your own lots.');
      return id;
    };
    const changed = (result: ChangeResult) => {
      if (result === 'CLOSED') throw new AppError(409, 'LOT_CLOSED', 'This lot has already closed.');
      if (result === 'HAS_BIDS') throw new AppError(409, 'LOT_HAS_BIDS', 'Someone has already bid on this lot, so it can no longer be changed.');
      return { lot: views.lot(result, ctx.clock()) };
    };

    app.put<{ Params: { id: string } }>('/lots/:id', async (request) => {
      const id = ownLotId(request.params.id, requireRole(request, 'SELLER', 'ADMIN'));
      return changed(await ctx.engine.edit(id, parse(editLotSchema, request.body)));
    });

    app.post<{ Params: { id: string } }>('/lots/:id/withdraw', async (request) => {
      const user = requireRole(request, 'SELLER', 'ADMIN');
      return changed(await ctx.engine.withdraw(ownLotId(request.params.id, user), user.role === 'ADMIN'));
    });
  };
}
