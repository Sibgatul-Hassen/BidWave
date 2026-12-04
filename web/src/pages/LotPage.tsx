import { ArrowLeft, Gavel, Heart, Lock, Projector, Timer, Trophy } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ActivityFeed, Leaderboard } from '../components/ActivityFeed.tsx';
import { AnimatedMoney, CauseProgress, Countdown, CountdownRing, Flash, StatusPill, StrategyBadge } from '../components/Live.tsx';
import { LotActions } from '../components/LotActions.tsx';
import { LotArt } from '../components/LotArt.tsx';
import { Page } from '../components/Page.tsx';
import { useToast } from '../components/Toasts.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useNow } from '../lib/clock.ts';
import { clockTime, currencySymbol, formatMoney, parseMoney } from '../lib/format.ts';
import { lotFromMessage, useLive, useRefetch } from '../lib/realtime.ts';
import type { AuctionEvent, BidResponse, Lot, LotDetail, PublicBid, Standing, User } from '../lib/types.ts';
import NotFound from './NotFound.tsx';

const EXPLAIN: Record<Lot['strategy'], string> = {
  ENGLISH: 'Open ascending auction. Each bid must beat the current price by at least the increment. A bid in the final 10 seconds adds 30 seconds to the clock.',
  DUTCH: 'The price falls on a clock. The first bidder to accept the current price wins immediately and pays exactly that price.',
  SEALED: 'Bids are secret. When the clock runs out, the highest bidder wins and pays the second-highest bid (or the starting price). You can raise your bid, never lower it.',
};

function Confetti() {
  const pieces = Array.from({ length: 28 }, (_, i) => i);
  const colours = ['#ff6a3d', '#f6c65b', '#6ef2cf', '#86b8ff'];
  return (
    <div className="confetti" aria-hidden>
      {pieces.map((i) => {
        const angle = (i / pieces.length) * Math.PI * 2;
        const dist = 120 + (i % 5) * 34;
        return (
          <motion.span
            key={i}
            style={{ background: colours[i % colours.length] }}
            initial={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }}
            animate={{ x: Math.cos(angle) * dist, y: Math.sin(angle) * dist + 60, opacity: 0, rotate: 360 + i * 20, scale: 0.6 }}
            transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }}
          />
        );
      })}
    </div>
  );
}

function DutchMeter({ lot }: { lot: Lot }) {
  const now = useNow(100);
  if (!lot.dutch || lot.status !== 'ACTIVE' || !lot.dutch.nextDropAt) return null;
  const left = Math.max(0, lot.dutch.nextDropAt - now);
  const frac = 1 - left / lot.dutch.dropIntervalMs;
  return (
    <div className="dutch-meter">
      <div className="row between">
        <span className="subtle">
          Drops {formatMoney(lot.dutch.dropCents)} in <span className="mono">{Math.ceil(left / 1000)}s</span>
        </span>
        <span className="subtle">
          floor <span className="mono">{formatMoney(lot.dutch.floorCents)}</span>
        </span>
      </div>
      <div className="dutch-track">
        <span style={{ transform: `scaleX(${Math.min(1, Math.max(0, frac))})` }} />
      </div>
    </div>
  );
}

function BidPanel({ lot, user, viewer, onAccepted }: { lot: Lot; user: User | null; viewer: LotDetail['viewer']; onAccepted: (r: Extract<BidResponse, { status: 'ACCEPTED' }>) => void }) {
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const now = useNow(1000);

  // Raising a sealed bid starts from your own last bid, which only you can see.
  const ownSealed = lot.strategy === 'SEALED' ? viewer?.myBestCents : null;
  const min = ownSealed != null ? ownSealed + lot.minIncrementCents : lot.minNextCents;
  const inc = lot.minIncrementCents;
  const chips = lot.strategy === 'SEALED' ? [min, min + inc * 5, min + inc * 10] : [min, min + inc, min + inc * 3, min + inc * 9];

  const submit = useCallback(
    async (cents: number) => {
      setBusy(true);
      setError(null);
      try {
        const r = await api<BidResponse>(`/lots/${lot.id}/bids`, { method: 'POST', body: { amountCents: cents }, accept: [409] });
        if (r.status === 'ACCEPTED') {
          onAccepted(r);
          setAmount('');
          if (lot.strategy === 'DUTCH') toast({ tone: 'success', title: 'It is yours!', body: `You took ${lot.title} at ${formatMoney(r.amountCents)}.` });
          else if (lot.strategy === 'SEALED') toast({ tone: 'success', title: 'Sealed bid placed', body: `Your secret bid of ${formatMoney(r.amountCents)} is in.` });
          else toast({ tone: 'success', title: 'You are the highest bidder', body: `${formatMoney(r.amountCents)} on ${lot.title}.` });
          if (r.extended) toast({ tone: 'flare', title: 'Anti-sniping kicked in', body: 'Your late bid added 30 seconds for everyone.' });
        } else {
          setError(r.message);
          if (r.minNextCents) setAmount((r.minNextCents / 100).toFixed(r.minNextCents % 100 ? 2 : 0));
          inputRef.current?.focus();
        }
      } catch (e) {
        setError(e instanceof ApiError ? e.message : 'Could not place that bid. Please try again.');
      } finally {
        setBusy(false);
      }
    },
    [lot, onAccepted, toast],
  );

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cents = parseMoney(amount);
    if (cents === null) {
      setError(`Enter an amount, for example ${formatMoney(min).replace(/\.00$/, '')}.`);
      return;
    }
    void submit(cents);
  };

  if (lot.status === 'CLOSED') {
    return (
      <div className={`bid-result ${lot.winnerId ? 'is-sold' : ''}`}>
        <Trophy size={22} />
        {lot.winnerId ? (
          <div>
            <strong>{lot.winnerId === user?.id ? 'You won this lot!' : `Sold to ${lot.winnerName}`}</strong>
            <span className="muted">
              Final price <span className="mono">{formatMoney(lot.finalCents)}</span>
              {lot.strategy === 'SEALED' && ' (second-price rule)'}
            </span>
          </div>
        ) : (
          <div>
            <strong>{lot.withdrawn ? 'This lot was withdrawn' : 'Closed without a winner'}</strong>
            <span className="muted">{lot.withdrawn ? 'Nobody pays anything.' : 'No bids reached this lot before the clock ran out.'}</span>
          </div>
        )}
      </div>
    );
  }
  if (lot.status === 'SCHEDULED' || now < lot.startsAt) {
    return (
      <div className="bid-note">
        <Timer size={18} /> Bidding opens at {clockTime(lot.startsAt)}. Stay on this page and it will open by itself.
      </div>
    );
  }
  if (!user) {
    return (
      <div className="bid-gate">
        <p className="muted">Sign in as a bidder to place a bid. It takes about ten seconds.</p>
        <div className="row gap-8 wrap">
          <Link to={`/login?next=/lots/${lot.id}`} className="btn btn-primary">
            Sign in to bid
          </Link>
          <Link to={`/register?next=/lots/${lot.id}`} className="btn btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }
  if (viewer?.isSeller) return <div className="bid-note">This is your lot. Sellers cannot bid on their own lots, which keeps the auction honest.</div>;
  if (user.role !== 'BIDDER') return <div className="bid-note">Bidding is for bidder accounts. You are signed in as {user.role.toLowerCase()}.</div>;

  if (lot.strategy === 'DUTCH') {
    return (
      <div className="bid-panel">
        <DutchMeter lot={lot} />
        <button type="button" className="btn btn-primary btn-lg btn-block bid-buy" disabled={busy} onClick={() => lot.currentCents && submit(lot.currentCents)}>
          {busy ? <span className="spinner" /> : <Gavel size={18} />} Buy now at {formatMoney(lot.currentCents)}
        </button>
        {error && <p className="form-error">{error}</p>}
      </div>
    );
  }

  const leading = lot.strategy === 'ENGLISH' && lot.leaderId === user.id;
  return (
    <form className="bid-panel" onSubmit={onSubmit} noValidate>
      {leading && (
        <motion.div className="bid-leading" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}>
          <span className="dot" /> You are the highest bidder
        </motion.div>
      )}
      {lot.strategy === 'SEALED' && viewer?.myBestCents != null && (
        <div className="bid-note">
          <Lock size={16} /> Your sealed bid: <span className="mono">{formatMoney(viewer.myBestCents)}</span>. You can raise it until the clock runs out.
        </div>
      )}
      <div className="chips bid-chips" role="group" aria-label="Quick bid amounts">
        {chips.map((c) => (
          <button key={c} type="button" className="chip mono" disabled={busy} onClick={() => setAmount((c / 100).toFixed(c % 100 ? 2 : 0))}>
            {formatMoney(c)}
          </button>
        ))}
      </div>
      <label className="bid-input">
        <span className="sr-only">Your bid amount</span>
        <span className="bid-currency" aria-hidden>
          {currencySymbol()}
        </span>
        <input
          ref={inputRef}
          className="input mono"
          inputMode="decimal"
          autoComplete="off"
          placeholder={(min / 100).toFixed(min % 100 ? 2 : 0)}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          aria-describedby="bid-help"
        />
      </label>
      <small id="bid-help" className="subtle">
        Minimum <span className="mono">{formatMoney(min)}</span>. Press <kbd>Enter</kbd> to bid.
      </small>
      <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
        {busy ? <span className="spinner" /> : <Gavel size={18} />}
        {lot.strategy === 'SEALED' ? 'Place sealed bid' : 'Place bid'}
      </button>
      <AnimatePresence>
        {error && (
          <motion.p className="form-error" role="alert" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            {error}
          </motion.p>
        )}
      </AnimatePresence>
    </form>
  );
}

export default function LotPage() {
  const { id } = useParams();
  const lotId = Number(id);
  const { user } = useAuth();
  const toast = useToast();
  const [lot, setLot] = useState<Lot | null>(null);
  const [event, setEvent] = useState<AuctionEvent | null>(null);
  const [leaders, setLeaders] = useState<Standing[] | null>(null);
  const [bids, setBids] = useState<PublicBid[]>([]);
  const [viewer, setViewer] = useState<LotDetail['viewer']>(null);
  const [missing, setMissing] = useState(false);
  const [snipe, setSnipe] = useState(0);
  const [celebrate, setCelebrate] = useState(false);

  const load = useCallback(() => {
    api<LotDetail>(`/lots/${lotId}`)
      .then((d) => {
        setLot(d.lot);
        setEvent(d.event);
        setLeaders(d.leaderboard);
        setBids(d.recentBids);
        setViewer(d.viewer);
      })
      .catch((e) => e instanceof ApiError && e.status === 404 && setMissing(true));
  }, [lotId]);

  useEffect(load, [load, user?.id]);
  useRefetch(load);

  useLive([`lot:${lotId}`, lot ? `event:${lot.eventId}` : null], (m) => {
    if (m.type === 'EVENT_PROGRESS') {
      if (m.data.event.id === lot?.eventId) setEvent(m.data.event);
      return;
    }
    const target = lotFromMessage(m);
    if (!target || target.id !== lotId) return;
    switch (m.type) {
      case 'BID_ACCEPTED':
        setLot(m.data.lot);
        setLeaders(m.data.leaderboard);
        setBids((b) => [{ id: m.data.activity.id, lotId, bidderName: m.data.activity.bidderName, amountCents: m.data.activity.amountCents, placedAt: m.data.activity.placedAt }, ...b.filter((x) => x.id !== m.data.activity.id)].slice(0, 20));
        break;
      case 'SEALED_BID':
        setLot(m.data.lot);
        setBids((b) => [{ id: m.data.activity.id, lotId, bidderName: null, amountCents: null, placedAt: m.data.activity.placedAt }, ...b].slice(0, 20));
        break;
      case 'TIMER_EXTENDED':
        setLot(m.data.lot);
        setSnipe(Date.now());
        break;
      case 'LOT_CLOSED':
        setLot(m.data.lot);
        setLeaders(m.data.leaderboard);
        if (m.data.lot.winnerId) {
          setCelebrate(true);
          window.setTimeout(() => setCelebrate(false), 2200);
        }
        if (user && m.data.lot.winnerId === user.id) toast({ tone: 'success', title: 'You won!', body: `${m.data.lot.title} is yours for ${formatMoney(m.data.lot.finalCents)}.` });
        break;
      case 'PRICE_DROP':
      case 'LOT_OPENED':
        setLot(m.data.lot);
        break;
      default:
    }
  });

  useEffect(() => {
    if (!snipe) return;
    const t = window.setTimeout(() => setSnipe(0), 4000);
    return () => window.clearTimeout(t);
  }, [snipe]);

  const toggleWatch = async () => {
    if (!viewer) return;
    try {
      const r = await api<{ watching: boolean }>(`/lots/${lotId}/watch`, { method: viewer.watching ? 'DELETE' : 'PUT' });
      setViewer({ ...viewer, watching: r.watching });
      toast({ tone: 'info', title: r.watching ? 'Added to your watchlist' : 'Removed from your watchlist' });
    } catch (e) {
      toast({ tone: 'error', title: 'Could not update your watchlist', body: (e as Error).message });
    }
  };

  const onAccepted = useCallback((r: Extract<BidResponse, { status: 'ACCEPTED' }>) => {
    setLot(r.lot);
    setViewer((v) => (v ? { ...v, myBestCents: Math.max(v.myBestCents ?? 0, r.amountCents) } : v));
  }, []);

  if (missing) return <NotFound />;
  if (!lot) {
    return (
      <Page>
        <div className="container lot-layout">
          <div className="skeleton" style={{ aspectRatio: '4 / 3' }} />
          <div className="skeleton" style={{ height: 520 }} />
        </div>
      </Page>
    );
  }

  const hidden = lot.strategy === 'SEALED' && lot.status !== 'CLOSED';
  const price = lot.status === 'CLOSED' ? lot.finalCents : lot.currentCents;
  const label =
    lot.status === 'CLOSED' ? (lot.winnerId ? 'Sold for' : 'Closed') : lot.strategy === 'DUTCH' ? 'Asking now' : lot.strategy === 'SEALED' ? 'Sealed bids' : lot.bidCount ? 'Current bid' : 'Starting at';

  return (
    <Page title={lot.title}>
      <div className="container">
        <Link to={event ? `/events/${event.id}` : '/auctions'} className="back-link">
          <ArrowLeft size={16} /> {event?.title ?? 'All auctions'}
        </Link>
        <div className="lot-layout">
          <section className="lot-main">
            <motion.div className="lot-art-frame" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.6 }}>
              <LotArt seed={lot.artSeed} variant={lot.id} title={lot.title} />
              <div className="lot-card-badges">
                <StatusPill lot={lot} />
                <StrategyBadge strategy={lot.strategy} label={lot.strategyLabel} />
              </div>
            </motion.div>
            <div className="lot-intro">
              <span className="eyebrow">
                {lot.category} · offered by {lot.sellerName}
              </span>
              <h1 className="display display-l">{lot.title}</h1>
              <p className="lead">{lot.description}</p>
            </div>
            <dl className="lot-facts panel panel-pad">
              <div>
                <dt>Format</dt>
                <dd>{lot.strategyLabel}</dd>
              </div>
              <div>
                <dt>Starting price</dt>
                <dd className="mono">{formatMoney(lot.startingCents)}</dd>
              </div>
              <div>
                <dt>{lot.strategy === 'DUTCH' ? 'Floor price' : 'Minimum increment'}</dt>
                <dd className="mono">{formatMoney(lot.strategy === 'DUTCH' ? lot.dutch?.floorCents : lot.minIncrementCents)}</dd>
              </div>
              <div>
                <dt>Bids</dt>
                <dd className="mono">{lot.bidCount}</dd>
              </div>
              <div>
                <dt>Scheduled close</dt>
                <dd className="mono">{clockTime(lot.originalEndsAt)}</dd>
              </div>
              <div>
                <dt>Anti-snipe extensions</dt>
                <dd className="mono">{lot.extensions}</dd>
              </div>
            </dl>
            <div className="panel panel-pad lot-explain">
              <h2 className="eyebrow">How this auction works</h2>
              <p className="muted">{EXPLAIN[lot.strategy]}</p>
            </div>
            {event && (
              <Link to={`/events/${event.id}`} className="panel panel-pad lot-cause">
                <span className="eyebrow">{event.practice ? 'Practice lot: play money only' : 'Every bid supports'}</span>
                <strong>{event.cause}</strong>
                <CauseProgress event={event} />
              </Link>
            )}
          </section>

          {/* layoutRoot: the sidebar is sticky, so leaderboard re-ranking animations measure relative to it */}
          <motion.aside className="lot-side" layoutRoot>
            <div className={`panel bid-card ${snipe ? 'is-sniped' : ''}`}>
              <AnimatePresence>
                {snipe > 0 && (
                  <motion.div className="snipe-banner" initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -20 }}>
                    <Timer size={16} /> Anti-sniping! A late bid added 30 seconds.
                  </motion.div>
                )}
              </AnimatePresence>
              {celebrate && <Confetti />}
              <div className="bid-card-top">
                <div className="stack gap-4">
                  <span className="label">{label}</span>
                  {hidden ? (
                    <span className="price-xl sealed-price">
                      <Lock size={30} /> <span className="mono">{lot.bidCount}</span>
                      <small>sealed {lot.bidCount === 1 ? 'bid' : 'bids'}</small>
                    </span>
                  ) : (
                    <Flash value={price}>
                      <AnimatedMoney cents={price} className="price-xl" />
                    </Flash>
                  )}
                  <span className="bid-leader">
                    {lot.status === 'CLOSED'
                      ? lot.winnerName
                        ? `Winner: ${lot.winnerName}`
                        : 'No winner'
                      : lot.leaderName
                        ? lot.leaderId === user?.id
                          ? 'You are leading'
                          : `Leading: ${lot.leaderName}`
                        : hidden
                          ? 'The leader stays secret until the end'
                          : lot.strategy === 'DUTCH'
                            ? 'First to accept wins'
                            : 'No bids yet. Open the bidding!'}
                  </span>
                </div>
                <CountdownRing lot={lot} />
              </div>
              <BidPanel lot={lot} user={user} viewer={viewer} onAccepted={onAccepted} />
              <div className="bid-card-actions">
                {viewer && (
                  <button type="button" className={`btn btn-quiet btn-sm ${viewer.watching ? 'is-watching' : ''}`} onClick={toggleWatch} aria-pressed={viewer.watching}>
                    <Heart size={15} fill={viewer.watching ? 'currentColor' : 'none'} /> {viewer.watching ? 'Watching' : 'Watch'}
                  </button>
                )}
                <Link to={`/audience/${lot.eventId}?lot=${lot.id}`} className="btn btn-quiet btn-sm">
                  <Projector size={15} /> Show on projector
                </Link>
                <LotActions lot={lot} />
                <span className="subtle bid-card-countdown">
                  <Countdown lot={lot} />
                </span>
              </div>
            </div>

            <div className="panel panel-pad">
              <h2 className="eyebrow side-title">Leaderboard</h2>
              <Leaderboard standings={leaders} meId={user?.id} />
            </div>
            <div className="panel panel-pad">
              <h2 className="eyebrow side-title">Bid history</h2>
              <ActivityFeed items={bids} highlightName={user?.displayName} />
            </div>
          </motion.aside>
        </div>
      </div>
    </Page>
  );
}
