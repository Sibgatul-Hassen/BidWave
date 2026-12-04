import { ArrowRight, Lock, Projector, ShieldCheck, Timer, TrendingDown, TrendingUp } from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { FairnessDiagram } from '../components/FairnessDiagram.tsx';
import { AnimatedCount, AnimatedMoney } from '../components/Live.tsx';
import { LiveCollage } from '../components/LiveCollage.tsx';
import { Page } from '../components/Page.tsx';
import { QuoteCarousel } from '../components/QuoteCarousel.tsx';
import { SeaBackdrop } from '../components/SeaBackdrop.tsx';
import { api } from '../lib/api.ts';
import { useLive, useRefetch } from '../lib/realtime.ts';
import type { LiveStats, Lot } from '../lib/types.ts';

const rise = (delay: number) => ({
  initial: { opacity: 0, y: 26, filter: 'blur(8px)' },
  animate: { opacity: 1, y: 0, filter: 'blur(0px)' },
  transition: { duration: 0.8, delay, ease: [0.22, 1, 0.36, 1] as const },
});

const reveal = {
  initial: { opacity: 0, y: 40 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-80px' },
  transition: { duration: 0.8, ease: [0.22, 1, 0.36, 1] as const },
};

const FORMATS = [
  {
    type: 'english',
    icon: TrendingUp,
    title: 'English',
    tagline: 'Open and rising',
    body: 'Everyone sees every bid. The highest bid when time runs out wins. A bid in the final 10 seconds adds 30 more, so the win goes to the best offer, not the fastest thumb.',
  },
  {
    type: 'dutch',
    icon: TrendingDown,
    title: 'Dutch',
    tagline: 'Falling clock',
    body: 'The price starts high and drops on a timer. The first person to accept the current price takes it home on the spot. Nerve beats patience.',
  },
  {
    type: 'sealed',
    icon: Lock,
    title: 'Sealed',
    tagline: 'Secret, second-price',
    body: 'Bids stay hidden until the hammer falls. The highest bidder wins but pays the runner-up price, so the smartest bid is simply what it is worth to you.',
  },
];

function upsert(list: Lot[], lot: Lot): Lot[] {
  const i = list.findIndex((l) => l.id === lot.id);
  if (i === -1) return list;
  const next = list.slice();
  next[i] = lot;
  return next;
}

export default function Home() {
  const [stats, setStats] = useState<LiveStats | null>(null);

  const load = useCallback(() => {
    api<LiveStats>('/stats/live')
      .then(setStats)
      .catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(load, 20_000);
    return () => window.clearInterval(id);
  }, [load]);

  useRefetch(load);
  useLive(['global'], (m) => {
    setStats((s) => {
      if (!s) return s;
      switch (m.type) {
        case 'BID_ACCEPTED':
        case 'SEALED_BID':
          return {
            ...s,
            featured: upsert(s.featured, m.data.lot),
            activity: [m.data.activity, ...s.activity.filter((a) => a.id !== m.data.activity.id)].slice(0, 14),
            bidsLastHour: s.bidsLastHour + 1,
            totalBids: s.totalBids + 1,
            engine: { ...s.engine, lockAcquisitions: s.engine.lockAcquisitions + 1 },
          };
        case 'TIMER_EXTENDED':
          return { ...s, featured: upsert(s.featured, m.data.lot), engine: { ...s.engine, extensions: s.engine.extensions + 1 } };
        case 'PRICE_DROP':
          return { ...s, featured: upsert(s.featured, m.data.lot) };
        case 'EVENT_PROGRESS': {
          const events = s.events.map((e) => (e.id === m.data.event.id ? m.data.event : e));
          // Practice-floor play money is never shown as money raised for causes.
          return { ...s, events, raisedCents: events.filter((e) => !e.practice).reduce((sum, e) => sum + e.raisedCents, 0) };
        }
        default:
          return s;
      }
    });
    if (m.type === 'LOT_CLOSED' || m.type === 'LOT_CREATED' || m.type === 'LOT_OPENED') load();
  });

  const lotIds = stats?.featured.map((l) => l.id) ?? [];

  return (
    <Page className="home">
      {/* ---- hero ---------------------------------------------------------- */}
      <section className="hero">
        <div className="hero-sea">
          <SeaBackdrop lotIds={lotIds} />
        </div>
        <div className="hero-veil" aria-hidden />
        <div className="container hero-inner">
          <div className="hero-copy">
            <motion.span className="pill pill-live hero-pill" {...rise(0.05)}>
              <span className="dot dot-live" />
              {stats ? `Live now · ${stats.liveLots} lots open` : 'Connecting to the floor…'}
            </motion.span>
            <motion.h1 className="display display-xl hero-title" {...rise(0.12)}>
              Every bid
              <br />
              makes a <em>wave</em>.
            </motion.h1>
            <motion.p className="lead hero-lead" {...rise(0.22)}>
              BidWave is a real-time auction house for fundraisers and clubs. A whole room bids from their phones, every screen sees
              the same price within milliseconds, and no bid is ever lost in the crush.
            </motion.p>
            <motion.div className="hero-ctas" {...rise(0.32)}>
              <Link to="/auctions" className="btn btn-primary btn-lg">
                Join the live floor <ArrowRight size={18} />
              </Link>
              <Link to="/audience" className="btn btn-ghost btn-lg">
                <Projector size={18} /> Audience screen
              </Link>
            </motion.div>
            <motion.p className="hero-hint subtle" {...rise(0.42)}>
              Each glowing light on the sea is a live lot. Every real bid sends a ripple across it. Click the water to make your own.
            </motion.p>
          </div>
        </div>
        <motion.div className="container hero-stats" {...rise(0.5)}>
          <div className="hero-stat">
            <span className="hero-stat-value mono">{stats ? <AnimatedCount value={stats.liveLots} /> : '—'}</span>
            <span className="hero-stat-label">lots live now</span>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-value mono">{stats ? <AnimatedCount value={stats.bidsLastHour} /> : '—'}</span>
            <span className="hero-stat-label">bids this hour</span>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-value">{stats ? <AnimatedMoney cents={stats.raisedCents} /> : '—'}</span>
            <span className="hero-stat-label">raised for causes</span>
          </div>
          <div className="hero-stat">
            <span className="hero-stat-value mono">{stats ? <AnimatedCount value={stats.engine.conflicts} /> : '—'}</span>
            <span className="hero-stat-label">lost or clashing bids</span>
          </div>
        </motion.div>
      </section>

      {/* ---- the live collage ------------------------------------------------------ */}
      <section className="section">
        <div className="container">
          <motion.div className="section-head" {...reveal}>
            <div>
              <span className="eyebrow">The floor, right now</span>
              <h2 className="display display-l">
                Live from the <em>auction house</em>
              </h2>
              <p className="lead">Real lots, real bids, real causes. The collage changes every two seconds, so hover over it to hold a moment still.</p>
            </div>
            <Link to="/auctions" className="btn btn-ghost">
              Browse every lot <ArrowRight size={16} />
            </Link>
          </motion.div>
          <motion.div {...reveal}>{stats ? <LiveCollage stats={stats} /> : <div className="collage-skeleton skeleton" />}</motion.div>
        </div>
      </section>

      {/* ---- fairness ----------------------------------------------------------------- */}
      <section className="section fair">
        <div className="container fair-grid">
          <motion.div {...reveal}>
            <span className="eyebrow">Built to be fair</span>
            <h2 className="display display-l">
              Two taps in the same millisecond. <em>Neither</em> gets lost.
            </h2>
            <p className="lead">
              When a hundred phones bid at once, a naive system reads the same old price twice and quietly overwrites one of the bids. BidWave
              makes that impossible.
            </p>
            <ul className="fair-points">
              <li>
                <ShieldCheck size={20} />
                <div>
                  <strong>One lock per lot</strong>
                  <span>Bids on the same lot queue in arrival order. Bids on different lots never wait for each other.</span>
                </div>
              </li>
              <li>
                <Lock size={20} />
                <div>
                  <strong>Version-checked writes</strong>
                  <span>Every update must match the version it read. A second, independent safety net in the database.</span>
                </div>
              </li>
              <li>
                <Timer size={20} />
                <div>
                  <strong>Anti-sniping</strong>
                  <span>A bid in the final 10 seconds adds 30 more, and every screen sees the countdown jump.</span>
                </div>
              </li>
            </ul>
          </motion.div>
          <motion.div className="panel fair-visual" {...reveal}>
            <FairnessDiagram />
          </motion.div>
        </div>
      </section>

      {/* ---- quotes --------------------------------------------------------------- */}
      <section className="section quotes-section">
        <div className="container">
          <motion.div {...reveal}>
            <QuoteCarousel />
          </motion.div>
        </div>
      </section>

      {/* ---- formats -------------------------------------------------------------- */}
      <section className="section">
        <div className="container">
          <motion.div className="section-head" {...reveal}>
            <div>
              <span className="eyebrow">Three ways to win</span>
              <h2 className="display display-l">
                Pick the format that fits the <em>room</em>
              </h2>
            </div>
          </motion.div>
          <div className="formats">
            {FORMATS.map((f, i) => (
              <motion.article key={f.type} className={`format-card panel strategy-${f.type}`} {...reveal} transition={{ ...reveal.transition, delay: i * 0.1 }}>
                <div className={`format-visual fv-${f.type}`} aria-hidden>
                  {f.type === 'english' && [0, 1, 2, 3, 4].map((b) => <span key={b} style={{ animationDelay: `${b * 0.18}s` }} />)}
                  {f.type === 'dutch' && (
                    <>
                      <span className="fv-clock" />
                      <span className="fv-price mono">$120</span>
                    </>
                  )}
                  {f.type === 'sealed' && (
                    <>
                      <span className="fv-envelope" />
                      <Lock size={22} className="fv-lock" />
                    </>
                  )}
                </div>
                <span className="format-icon">
                  <f.icon size={20} />
                </span>
                <span className="eyebrow">{f.tagline}</span>
                <h3 className="display display-m">{f.title}</h3>
                <p className="muted">{f.body}</p>
              </motion.article>
            ))}
          </div>
        </div>
      </section>

      {/* ---- call to action ------------------------------------------------------------ */}
      <section className="section">
        <div className="container">
          <motion.div className="cta panel" {...reveal}>
            <div>
              <span className="eyebrow">Running a fundraiser?</span>
              <h2 className="display display-l">
                Turn your next event into a <em>live show</em>.
              </h2>
              <p className="lead">Open a seller studio, list your lots and put the audience screen on the projector. The room does the rest.</p>
            </div>
            <div className="cta-actions">
              <Link to="/register?role=seller" className="btn btn-primary btn-lg">
                Open a seller studio <ArrowRight size={18} />
              </Link>
              <Link to="/auctions" className="btn btn-ghost btn-lg">
                See it live first
              </Link>
            </div>
          </motion.div>
        </div>
      </section>
    </Page>
  );
}
