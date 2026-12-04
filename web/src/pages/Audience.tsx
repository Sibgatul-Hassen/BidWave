import { ArrowLeft, Lock, Maximize, Minimize, Pin } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ActivityFeed } from '../components/ActivityFeed.tsx';
import { AnimatedMoney, CauseProgress, CountdownRing, Flash, StrategyBadge } from '../components/Live.tsx';
import { LogoMark, Wordmark } from '../components/Logo.tsx';
import { QRCode } from '../components/QRCode.tsx';
import { SeaBackdrop } from '../components/SeaBackdrop.tsx';
import { api } from '../lib/api.ts';
import { useJoinOrigin } from '../lib/joinOrigin.ts';
import { formatMoney } from '../lib/format.ts';
import { lotFromMessage, useLive, useRefetch } from '../lib/realtime.ts';
import type { Activity, AuctionEvent, Lot } from '../lib/types.ts';
import { applyLotMessage } from './Auctions.tsx';

export default function Audience() {
  const { eventId: eventParam } = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const urlPin = Number(search.get('lot')) || null;
  const join = useJoinOrigin();

  const [events, setEvents] = useState<AuctionEvent[]>([]);
  const [event, setEvent] = useState<AuctionEvent | null>(null);
  const [lots, setLots] = useState<Lot[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [featuredId, setFeaturedId] = useState<number | null>(urlPin);
  const [snipe, setSnipe] = useState(0);
  const [sold, setSold] = useState<Lot | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    document.title = 'Audience screen · BidWave';
    api<{ events: AuctionEvent[] }>('/events')
      .then((r) => setEvents(r.events))
      .catch(() => {});
  }, []);

  const autoEvent = useRef<number | null>(null);
  const eventId = useMemo(() => {
    if (eventParam) return Number(eventParam);
    // Open on a running showcase, else the busiest event, and then stay there while it has live lots.
    const showcase = events.find((e) => e.showcaseLive);
    if (showcase) autoEvent.current = showcase.id;
    else if (!events.some((e) => e.id === autoEvent.current && e.liveCount > 0)) {
      autoEvent.current = [...events].sort((a, b) => b.liveCount - a.liveCount)[0]?.id ?? null;
    }
    return autoEvent.current;
  }, [eventParam, events]);

  const load = useCallback(() => {
    if (!eventId) return;
    api<{ event: AuctionEvent; lots: Lot[]; activity: Activity[] }>(`/events/${eventId}`)
      .then((r) => {
        setEvent(r.event);
        setLots(r.lots);
        setActivity(r.activity);
      })
      .catch(() => {});
  }, [eventId]);
  useEffect(load, [load]);
  useRefetch(load);

  // A running showcase holds the screen, however much happens on other lots.
  const pinned = urlPin ?? lots.find((l) => l.showcase && l.status === 'ACTIVE')?.id ?? null;

  useLive([eventId ? `event:${eventId}` : null], (m) => {
    if (m.type === 'EVENT_PROGRESS') {
      if (m.data.event.id === eventId) setEvent(m.data.event);
      setEvents((list) => list.map((e) => (e.id === m.data.event.id ? m.data.event : e)));
      return;
    }
    const lot = lotFromMessage(m);
    if (!lot || lot.eventId !== eventId) return;
    switch (m.type) {
      case 'BID_ACCEPTED':
      case 'SEALED_BID':
        setLots((l) => applyLotMessage(l, lot));
        setActivity((a) => [m.data.activity, ...a].slice(0, 12));
        if (!pinned) setFeaturedId(lot.id);
        break;
      case 'TIMER_EXTENDED':
        setLots((l) => applyLotMessage(l, lot));
        if (!pinned || pinned === lot.id) setSnipe(Date.now());
        break;
      case 'LOT_CLOSED':
        setLots((l) => applyLotMessage(l, lot));
        if (lot.winnerId && (!pinned || pinned === lot.id)) setSold(lot);
        break;
      case 'LOT_CREATED':
        setLots((l) => applyLotMessage(l, lot, true));
        break;
      default:
        setLots((l) => applyLotMessage(l, lot));
    }
  });

  useEffect(() => {
    if (!snipe) return;
    const t = window.setTimeout(() => setSnipe(0), 3500);
    return () => window.clearTimeout(t);
  }, [snipe]);
  useEffect(() => {
    if (!sold) return;
    const t = window.setTimeout(() => setSold(null), 6500);
    return () => window.clearTimeout(t);
  }, [sold]);
  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const liveLots = lots.filter((l) => l.status === 'ACTIVE');
  const featured =
    lots.find((l) => l.id === (pinned ?? featuredId) && (l.status === 'ACTIVE' || l.id === urlPin)) ??
    liveLots.find((l) => activity.some((a) => a.lotId === l.id)) ??
    [...liveLots].sort((a, b) => a.endsAt - b.endsAt)[0] ??
    null;
  const joinUrl = featured ? `${join.origin}/lots/${featured.id}` : `${join.origin}/auctions`;
  const hidden = featured?.strategy === 'SEALED' && featured.status !== 'CLOSED';

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.();
  };

  return (
    <main id="main" className={`audience ${snipe ? 'is-sniped' : ''}`}>
      <div className="audience-sea">
        <SeaBackdrop lotIds={liveLots.map((l) => l.id)} intensity={0.8} interactive={false} />
      </div>
      <div className="audience-veil" aria-hidden />

      <header className="audience-bar">
        <Link to="/" className="brand" aria-label="Back to BidWave">
          <LogoMark />
          <Wordmark />
        </Link>
        <span className="pill pill-live">
          <span className="dot dot-live" /> Live
        </span>
        <div className="audience-bar-right">
          {events.length > 1 && (
            <label className="audience-select">
              <span className="sr-only">Choose event</span>
              <select className="select" value={eventId ?? ''} onChange={(e) => navigate(`/audience/${e.target.value}`)}>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          {urlPin && (
            <Link to={`/audience/${eventId}`} className="btn btn-quiet btn-sm" title="Unpin and follow the action">
              <Pin size={15} /> Unpin
            </Link>
          )}
          <button type="button" className="icon-btn" onClick={toggleFullscreen} aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}>
            {fullscreen ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
          <Link to="/auctions" className="icon-btn" aria-label="Leave audience mode">
            <ArrowLeft size={17} />
          </Link>
        </div>
      </header>

      <div className="audience-stage">
        <section className="audience-lot">
          <AnimatePresence mode="wait">
            {featured ? (
              <motion.div
                key={featured.id}
                className="audience-lot-inner"
                initial={{ opacity: 0, y: 40, filter: 'blur(10px)' }}
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={{ opacity: 0, y: -30, filter: 'blur(10px)' }}
                transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="row gap-12 wrap">
                  <StrategyBadge strategy={featured.strategy} label={featured.strategyLabel} />
                  <span className="eyebrow">{featured.category}</span>
                </div>
                <h1 className="display audience-title">{featured.title}</h1>
                <div className="audience-price-row">
                  <div className="stack">
                    <span className="label">{featured.strategy === 'DUTCH' ? 'Asking now' : hidden ? 'Sealed bids' : featured.bidCount ? 'Current bid' : 'Starting at'}</span>
                    {hidden ? (
                      <span className="audience-price">
                        <Lock className="audience-lock" /> {featured.bidCount}
                      </span>
                    ) : (
                      <Flash value={featured.currentCents}>
                        <AnimatedMoney cents={featured.currentCents} className="audience-price" />
                      </Flash>
                    )}
                    <AnimatePresence mode="wait">
                      <motion.span key={featured.leaderName ?? 'none'} className="audience-leader" initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}>
                        {featured.leaderName ? (
                          <>
                            Leading: <strong>{featured.leaderName}</strong>
                          </>
                        ) : hidden ? (
                          'The leader stays secret until the hammer falls'
                        ) : featured.strategy === 'DUTCH' ? (
                          'First to accept wins'
                        ) : (
                          'Waiting for the first bid'
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </div>
                  <CountdownRing lot={featured} size={210} />
                </div>
              </motion.div>
            ) : (
              <motion.div key="none" className="audience-lot-inner" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                <h1 className="display audience-title">The floor is quiet.</h1>
                <p className="lead">New lots appear here the moment they open.</p>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <aside className="audience-side">
          <div className="audience-qr">
            <QRCode value={joinUrl} size={188} label="Scan to open this lot and bid" />
            <div>
              <span className="eyebrow">Scan to bid</span>
              <strong>Join from your phone</strong>
              <span className="mono audience-url">{join.reachable ? joinUrl.replace(/^https?:\/\//, '') : 'Connect this computer to Wi-Fi so phones can join.'}</span>
            </div>
          </div>
          {event && (
            <div className="panel panel-pad">
              <span className="eyebrow">{event.practice ? 'Practice floor: play money only' : 'Tonight we are raising money for'}</span>
              <strong className="audience-cause">{event.cause}</strong>
              <CauseProgress event={event} />
            </div>
          )}
          <div className="panel panel-pad audience-feed">
            <span className="eyebrow">Latest bids</span>
            <ActivityFeed items={activity.slice(0, 6)} showLot />
          </div>
        </aside>
      </div>

      {liveLots.length > 1 && (
        <div className="audience-ticker" aria-hidden>
          <div className="audience-ticker-track">
            {[...liveLots, ...liveLots].map((l, i) => (
              <span key={`${l.id}-${i}`} className="ticker-item">
                <span className="ticker-title">{l.title}</span>
                <span className="mono">{l.strategy === 'SEALED' ? 'sealed' : formatMoney(l.currentCents)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <AnimatePresence>
        {sold && (
          <motion.div className="audience-sold" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div initial={{ scale: 0.6, rotate: -6 }} animate={{ scale: 1, rotate: -3 }} transition={{ type: 'spring', stiffness: 200, damping: 14 }} className="sold-stamp display">
              Sold!
            </motion.div>
            <motion.p initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }} className="sold-line">
              <strong>{sold.title}</strong> goes to <strong>{sold.winnerName}</strong> for <span className="mono">{formatMoney(sold.finalCents)}</span>
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </main>
  );
}
