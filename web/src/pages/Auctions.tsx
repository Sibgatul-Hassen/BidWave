import { Search } from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { CauseProgress } from '../components/Live.tsx';
import { LotCard } from '../components/LotCard.tsx';
import { Page } from '../components/Page.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { TopBidders } from '../components/TopBidders.tsx';
import { api } from '../lib/api.ts';
import { serverNow } from '../lib/clock.ts';
import { useLive, useRefetch } from '../lib/realtime.ts';
import type { AuctionEvent, Lot, StrategyType } from '../lib/types.ts';

type View = 'live' | 'soon' | 'upcoming' | 'closed';
const VIEWS: { id: View; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'soon', label: 'Closing soon' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'closed', label: 'Results' },
];
const FORMATS: { id: StrategyType | 'ALL'; label: string }[] = [
  { id: 'ALL', label: 'All formats' },
  { id: 'ENGLISH', label: 'English' },
  { id: 'DUTCH', label: 'Dutch' },
  { id: 'SEALED', label: 'Sealed' },
];

export function applyLotMessage(list: Lot[], lot: Lot, insert = false): Lot[] {
  const i = list.findIndex((l) => l.id === lot.id);
  if (i === -1) return insert ? [lot, ...list] : list;
  const next = list.slice();
  next[i] = lot;
  return next;
}

export default function Auctions() {
  const [lots, setLots] = useState<Lot[] | null>(null);
  const [events, setEvents] = useState<AuctionEvent[]>([]);
  const [view, setView] = useState<View>('live');
  const [format, setFormat] = useState<StrategyType | 'ALL'>('ALL');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    Promise.all([api<{ lots: Lot[] }>('/lots?status=all'), api<{ events: AuctionEvent[] }>('/events')])
      .then(([l, e]) => {
        setLots(l.lots);
        setEvents(e.events);
      })
      .catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);
  useRefetch(load);

  useLive(['global'], (m) => {
    switch (m.type) {
      case 'BID_ACCEPTED':
      case 'SEALED_BID':
      case 'TIMER_EXTENDED':
      case 'PRICE_DROP':
      case 'LOT_CLOSED':
      case 'LOT_OPENED':
        setLots((l) => (l ? applyLotMessage(l, m.data.lot) : l));
        break;
      case 'LOT_CREATED':
        setLots((l) => (l ? applyLotMessage(l, m.data.lot, true) : l));
        break;
      case 'EVENT_PROGRESS':
        setEvents((list) => list.map((e) => (e.id === m.data.event.id ? m.data.event : e)));
        break;
      default:
    }
  });

  const visible = useMemo(() => {
    if (!lots) return [];
    const now = serverNow();
    const q = query.trim().toLowerCase();
    return lots
      .filter((l) => {
        if (view === 'live') return l.status === 'ACTIVE';
        if (view === 'soon') return l.status === 'ACTIVE' && l.endsAt - now <= 10 * 60_000;
        if (view === 'upcoming') return l.status === 'SCHEDULED';
        return l.status === 'CLOSED';
      })
      .filter((l) => format === 'ALL' || l.strategy === format)
      .filter((l) => !q || `${l.title} ${l.category} ${l.eventTitle ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => (view === 'closed' ? b.endsAt - a.endsAt : a.endsAt - b.endsAt));
  }, [lots, view, format, query]);

  const counts = useMemo(() => {
    const now = serverNow();
    const all = lots ?? [];
    return {
      live: all.filter((l) => l.status === 'ACTIVE').length,
      soon: all.filter((l) => l.status === 'ACTIVE' && l.endsAt - now <= 10 * 60_000).length,
      upcoming: all.filter((l) => l.status === 'SCHEDULED').length,
      closed: all.filter((l) => l.status === 'CLOSED').length,
    };
  }, [lots]);

  return (
    <Page title="Live auctions">
      <div className="container">
        <header className="page-head">
          <span className="eyebrow">The floor</span>
          <h1 className="display display-l">
            Live <em>auctions</em>
          </h1>
          <p className="lead">Every price on this page updates the instant a bid lands. There is no refresh button, because you never need one.</p>
        </header>

        {events.length > 0 && (
          <div className="event-strip">
            {events.map((e, i) => (
              <motion.div key={e.id} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
                <Link to={`/events/${e.id}`} className={`event-chip panel accent-${e.accent}`}>
                  <div className="row between gap-8">
                    <strong>{e.title}</strong>
                    <span className="pill">{e.liveCount} live</span>
                  </div>
                  <span className="subtle event-chip-cause">{e.cause}</span>
                  <CauseProgress event={e} compact />
                </Link>
              </motion.div>
            ))}
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: events.length * 0.06 }}>
              <TopBidders />
            </motion.div>
          </div>
        )}

        <div className="filters">
          <Segmented
            kind="tab"
            label="Filter by status"
            thumbId="view-thumb"
            idPrefix="view"
            controls="lot-results"
            value={view}
            onChange={setView}
            options={VIEWS.map((v) => ({
              value: v.id,
              label: (
                <>
                  {v.label} <span className="seg-count mono">{counts[v.id]}</span>
                </>
              ),
            }))}
          />
          <div className="chips" role="group" aria-label="Filter by format">
            {FORMATS.map((f) => (
              <button key={f.id} type="button" className={`chip ${format === f.id ? 'is-on' : ''}`} aria-pressed={format === f.id} onClick={() => setFormat(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <label className="search">
            <Search size={16} aria-hidden />
            <span className="sr-only">Search lots</span>
            <input className="input" type="search" placeholder="Search lots, categories, events" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
        </div>

        <h2 className="sr-only">Lots</h2>
        <div id="lot-results" role="tabpanel" aria-labelledby={`view-${view}`}>
        {error && <p className="form-error">{error}</p>}
        {!lots && !error && (
          <div className="lot-grid">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="skeleton lot-skeleton" />
            ))}
          </div>
        )}
        {lots && (
          <LayoutGroup>
            <motion.div className="lot-grid" layout>
              <AnimatePresence mode="popLayout">
                {visible.map((lot, i) => (
                  <LotCard key={lot.id} lot={lot} index={i} />
                ))}
              </AnimatePresence>
            </motion.div>
          </LayoutGroup>
        )}
        {lots && visible.length === 0 && (
          <div className="empty">
            <strong>Nothing here right now.</strong>
            <span>Try another filter. New lots appear on the live floor all the time.</span>
          </div>
        )}
        </div>
      </div>
    </Page>
  );
}
