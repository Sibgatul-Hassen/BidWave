import { Projector } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ActivityFeed } from '../components/ActivityFeed.tsx';
import { CauseProgress } from '../components/Live.tsx';
import { LotCard } from '../components/LotCard.tsx';
import { Page } from '../components/Page.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useLive, useRefetch } from '../lib/realtime.ts';
import type { Activity, AuctionEvent, Lot } from '../lib/types.ts';
import { applyLotMessage } from './Auctions.tsx';
import NotFound from './NotFound.tsx';

export default function EventPage() {
  const { id } = useParams();
  const eventId = Number(id);
  const [event, setEvent] = useState<AuctionEvent | null>(null);
  const [lots, setLots] = useState<Lot[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [missing, setMissing] = useState(false);

  const load = useCallback(() => {
    api<{ event: AuctionEvent; lots: Lot[]; activity: Activity[] }>(`/events/${eventId}`)
      .then((r) => {
        setEvent(r.event);
        setLots(r.lots);
        setActivity(r.activity);
      })
      .catch((e) => e instanceof ApiError && e.status === 404 && setMissing(true));
  }, [eventId]);
  useEffect(load, [load]);
  useRefetch(load);

  useLive([`event:${eventId}`], (m) => {
    switch (m.type) {
      case 'BID_ACCEPTED':
      case 'SEALED_BID':
        if (m.data.lot.eventId !== eventId) return;
        setLots((l) => applyLotMessage(l, m.data.lot));
        setActivity((a) => [m.data.activity, ...a].slice(0, 20));
        break;
      case 'TIMER_EXTENDED':
      case 'PRICE_DROP':
      case 'LOT_CLOSED':
      case 'LOT_OPENED':
        if (m.data.lot.eventId === eventId) setLots((l) => applyLotMessage(l, m.data.lot));
        break;
      case 'LOT_CREATED':
        if (m.data.lot.eventId === eventId) setLots((l) => applyLotMessage(l, m.data.lot, true));
        break;
      case 'EVENT_PROGRESS':
        if (m.data.event.id === eventId) setEvent(m.data.event);
        break;
      default:
    }
  });

  if (missing) return <NotFound />;
  const live = lots.filter((l) => l.status !== 'CLOSED');
  const closed = lots.filter((l) => l.status === 'CLOSED');

  return (
    <Page title={event?.title ?? 'Event'}>
      <div className="container">
        {event ? (
          <motion.header className={`event-hero panel accent-${event.accent}`} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>
            <div className="event-hero-copy">
              <span className="eyebrow">{event.practice ? 'Practice floor: play money only' : 'Fundraising for'}</span>
              <h1 className="display display-l">{event.cause}</h1>
              <p className="lead">{event.description}</p>
              <div className="row gap-12 wrap event-hero-meta">
                <span className="pill">{event.title}</span>
                <span className="subtle">Organised by {event.ownerName}</span>
              </div>
            </div>
            <div className="event-hero-side">
              <CauseProgress event={event} />
              <div className="row gap-12 wrap">
                <span className="pill pill-live">
                  <span className="dot dot-live" /> {event.liveCount} live
                </span>
                <span className="pill">{event.closedCount} closed</span>
              </div>
              <Link to={`/audience/${event.id}`} className="btn btn-ghost">
                <Projector size={17} /> Project this event
              </Link>
            </div>
          </motion.header>
        ) : (
          <div className="skeleton" style={{ height: 240 }} />
        )}

        <div className="event-layout">
          <div>
            <h2 className="display display-m section-title">Open lots</h2>
            <div className="lot-grid">
              <AnimatePresence mode="popLayout">
                {live.map((lot, i) => (
                  <LotCard key={lot.id} lot={lot} index={i} />
                ))}
              </AnimatePresence>
            </div>
            {live.length === 0 && event && <div className="empty">Every lot in this event has closed. Thank you to everyone who bid!</div>}
            {closed.length > 0 && (
              <>
                <h2 className="display display-m section-title">Results</h2>
                <div className="lot-grid">
                  {closed.map((lot, i) => (
                    <LotCard key={lot.id} lot={lot} index={i} />
                  ))}
                </div>
              </>
            )}
          </div>
          <aside className="event-aside">
            <div className="panel panel-pad sticky-panel">
              <h2 className="eyebrow">Live activity</h2>
              <ActivityFeed items={activity} showLot />
            </div>
          </aside>
        </div>
      </div>
    </Page>
  );
}
