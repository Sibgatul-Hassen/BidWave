import type { Database } from '../db/database.ts';
import type { EventRow } from '../domain/types.ts';
import type { DomainEvent, Publish } from '../engine/events.ts';
import type { Views } from '../services/views.ts';
import { strategyFor } from '../strategies/index.ts';
import type { SocketHub } from './SocketHub.ts';

/**
 * Turns engine events into public WebSocket messages. This is the one place
 * that decides what the world may see. Sealed-bid amounts and bidder names
 * never leave the server while a sealed lot is open.
 */
export function createPublisher(opts: {
  hub: SocketHub;
  views: Views;
  db: Database;
  clock?: () => number;
  /** Extra listeners (for example, the fraud analyser on close). */
  listeners?: ((event: DomainEvent) => void)[];
}): Publish {
  const { hub, views, db } = opts;
  const clock = opts.clock ?? Date.now;

  const progress = (eventId: number) => {
    const row = db.get<EventRow>('SELECT * FROM events WHERE id = ?', eventId);
    if (row) hub.broadcast([`event:${eventId}`, 'global'], 'EVENT_PROGRESS', { event: views.event(row) });
  };

  return (event) => {
    const now = clock();
    const row = event.lot;
    const topics = [`lot:${row.id}`, `event:${row.event_id}`, 'global'];
    const lot = views.lot(row, now);

    switch (event.kind) {
      case 'bid': {
        const reveals = strategyFor(row.strategy).revealsBids;
        const activity = {
          id: event.bid.id,
          lotId: row.id,
          lotTitle: row.title,
          eventId: row.event_id,
          strategy: row.strategy,
          sealed: !reveals,
          bidderName: reveals ? views.name(event.bid.bidderId) : null,
          amountCents: reveals ? event.bid.amountCents : null,
          placedAt: event.bid.placedAt,
        };
        if (reveals) {
          hub.broadcast(topics, 'BID_ACCEPTED', { lot, activity, leaderboard: views.standings(row) });
        } else {
          hub.broadcast(topics, 'SEALED_BID', { lot, activity });
        }
        if (event.extended) {
          hub.broadcast(topics, 'TIMER_EXTENDED', { lot, lotId: row.id, endsAt: row.ends_at, extensions: row.extensions });
        }
        progress(row.event_id);
        break;
      }
      case 'closed':
        hub.broadcast(topics, 'LOT_CLOSED', { lot, leaderboard: views.standings(row) });
        progress(row.event_id);
        break;
      case 'opened':
        hub.broadcast(topics, 'LOT_OPENED', { lot });
        break;
      case 'updated':
        hub.broadcast(['global'], 'REFRESH', {});
        break;
      case 'created':
        hub.broadcast(topics, 'LOT_CREATED', { lot });
        progress(row.event_id);
        break;
      case 'price':
        hub.broadcast(topics, 'PRICE_DROP', { lot, lotId: row.id, askingCents: event.askingCents, nextDropAt: event.nextDropAt });
        break;
    }
    for (const listener of opts.listeners ?? []) {
      try {
        listener(event);
      } catch (error) {
        console.error('[publisher] listener failed:', error instanceof Error ? error.message : error);
      }
    }
  };
}
