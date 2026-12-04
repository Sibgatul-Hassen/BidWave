import { Gavel, Lock, Pause, Play, Projector, ShieldCheck, Timer, TrendingDown, TrendingUp, Users, Zap } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react';
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useNow } from '../lib/clock.ts';
import { formatMoney, timeAgo } from '../lib/format.ts';
import { useJoinOrigin } from '../lib/joinOrigin.ts';
import type { LiveStats, Lot } from '../lib/types.ts';
import { AnimatedMoney, CauseProgress, Countdown, StrategyBadge } from './Live.tsx';
import { displayPrice, priceLabel } from './LotCard.tsx';
import { LotArt } from './LotArt.tsx';
import { QRCode } from './QRCode.tsx';

type Variant = 'slide' | 'rise' | 'flip' | 'blur' | 'zoom';

const VARIANTS: Record<Variant, Variants> = {
  slide: { enter: { x: '60%', opacity: 0 }, center: { x: 0, opacity: 1 }, exit: { x: '-40%', opacity: 0 } },
  rise: { enter: { y: 46, opacity: 0 }, center: { y: 0, opacity: 1 }, exit: { y: -46, opacity: 0 } },
  flip: { enter: { rotateX: -88, opacity: 0 }, center: { rotateX: 0, opacity: 1 }, exit: { rotateX: 88, opacity: 0 } },
  blur: { enter: { opacity: 0, filter: 'blur(10px)', scale: 1.04 }, center: { opacity: 1, filter: 'blur(0px)', scale: 1 }, exit: { opacity: 0, filter: 'blur(10px)' } },
  zoom: { enter: { scale: 1.18, opacity: 0 }, center: { scale: 1, opacity: 1 }, exit: { scale: 0.88, opacity: 0 } },
};
const FADE: Variants = { enter: { opacity: 0 }, center: { opacity: 1 }, exit: { opacity: 0 } };

interface Face {
  key: string;
  node: ReactNode;
}

function Tile({ faces, step, variant, delay, className, label }: { faces: Face[]; step: number; variant: Variant; delay: number; className: string; label: string }) {
  const reduce = useReducedMotion();
  if (faces.length === 0) return <div className={`tile ${className}`} />;
  const face = faces[step % faces.length]!;
  return (
    <div className={`tile ${className}`} aria-label={label} role="group">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={face.key}
          className="tile-face"
          variants={reduce ? FADE : VARIANTS[variant]}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: reduce ? 0.2 : 0.75, delay: reduce ? 0 : delay, ease: [0.22, 1, 0.36, 1] }}
        >
          {face.node}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function FeatureFace({ lot }: { lot: Lot }) {
  const hidden = lot.strategy === 'SEALED' && lot.status !== 'CLOSED';
  return (
    <Link to={`/lots/${lot.id}`} className="face-feature">
      <LotArt seed={lot.artSeed} variant={lot.id} className="face-art" />
      <div className="face-feature-shade" />
      <div className="face-feature-top">
        <span className="pill pill-live">
          <span className="dot dot-live" /> Live
        </span>
        <StrategyBadge strategy={lot.strategy} label={lot.strategyLabel} />
      </div>
      <div className="face-feature-body">
        <span className="eyebrow">{lot.eventTitle}</span>
        <h3 className="display">{lot.title}</h3>
        <div className="row between gap-12 wrap">
          <div className="stack">
            <span className="label">{priceLabel(lot)}</span>
            {hidden ? (
              <span className="face-big row gap-8">
                <Lock size={22} /> {lot.bidCount} sealed
              </span>
            ) : (
              <AnimatedMoney cents={displayPrice(lot)} className="face-big" />
            )}
          </div>
          <Countdown lot={lot} />
        </div>
      </div>
    </Link>
  );
}

function StatFace({ icon: Icon, value, label, tone }: { icon: ComponentType<{ size?: number }>; value: ReactNode; label: string; tone: string }) {
  return (
    <div className={`face-stat tone-${tone}`}>
      <span className="face-stat-icon">
        <Icon size={18} />
      </span>
      <span className="face-stat-value mono">{value}</span>
      <span className="face-stat-label">{label}</span>
    </div>
  );
}

const FORMATS = [
  { type: 'ENGLISH' as const, icon: TrendingUp, title: 'English', body: 'Open, ascending bids. Last-second bids add 30 seconds, so nobody can snipe.' },
  { type: 'DUTCH' as const, icon: TrendingDown, title: 'Dutch', body: 'The price falls on a clock. The first to accept wins on the spot.' },
  { type: 'SEALED' as const, icon: Lock, title: 'Sealed', body: 'Secret bids. The highest bidder wins and pays the second-highest price.' },
];

/**
 * The "smart collage": a bento grid of live components. Every 2 seconds the
 * collage changes: each tile swaps to its next face, staggered so the change
 * sweeps across the grid like a wave. Each tile has its own transition. It
 * pauses while hovered or focused, has a visible pause button (WCAG 2.2.2),
 * and falls back to gentle cross-fades for reduced-motion users.
 */
export function LiveCollage({ stats }: { stats: LiveStats }) {
  const [step, setStep] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [paused, setPaused] = useState(false);
  const now = useNow(5000);
  const { origin } = useJoinOrigin();
  const running = !hovered && !paused;

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setStep((s) => s + 1), 2000);
    return () => window.clearInterval(id);
  }, [running]);

  const faces = useMemo(() => {
    const live = stats.featured.filter((l) => l.status === 'ACTIVE');
    const feature: Face[] = live.map((lot) => ({ key: `f${lot.id}`, node: <FeatureFace lot={lot} /> }));

    const latest: Face[] = stats.activity.slice(0, 8).map((a) => ({
      key: `a${a.id}`,
      node: (
        <Link to={`/lots/${a.lotId}`} className="face-latest">
          <span className="eyebrow row gap-8">
            <Zap size={13} /> Latest bid
          </span>
          <span className="face-latest-amount mono">{a.sealed ? 'Sealed bid' : formatMoney(a.amountCents)}</span>
          <span className="face-latest-who">{a.sealed ? 'Someone' : a.bidderName} · {timeAgo(a.placedAt, now)}</span>
          <span className="face-latest-lot">{a.lotTitle}</span>
        </Link>
      ),
    }));

    const pulse: Face[] = [
      { key: 'p-live', node: <StatFace icon={Gavel} value={stats.liveLots} label="lots open right now" tone="flare" /> },
      { key: 'p-hour', node: <StatFace icon={Zap} value={stats.bidsLastHour} label="bids in the last hour" tone="mint" /> },
      { key: 'p-people', node: <StatFace icon={Users} value={stats.activeBiddersHour} label="bidders active this hour" tone="sky" /> },
      { key: 'p-ext', node: <StatFace icon={Timer} value={stats.engine.extensions} label="snipes stopped by anti-sniping" tone="gold" /> },
      { key: 'p-raised', node: <StatFace icon={ShieldCheck} value={formatMoney(stats.raisedCents)} label="raised for causes so far" tone="mint" /> },
    ];

    const causes: Face[] = stats.events.map((e) => ({
      key: `e${e.id}`,
      node: (
        <Link to={`/events/${e.id}`} className="face-cause">
          <div className="row between gap-12">
            <span className="eyebrow">{e.practice ? 'Practice floor' : 'Fundraising for'}</span>
            <span className="pill">{e.liveCount} live</span>
          </div>
          <h3 className="display">{e.cause}</h3>
          <span className="subtle">{e.title}</span>
          <CauseProgress event={e} compact />
        </Link>
      ),
    }));

    const formats: Face[] = FORMATS.map((f) => ({
      key: f.type,
      node: (
        <div className={`face-format strategy-${f.type.toLowerCase()}`}>
          <span className="face-format-icon">
            <f.icon size={22} />
          </span>
          <h3>{f.title}</h3>
          <p>{f.body}</p>
        </div>
      ),
    }));

    const join: Face[] = [
      {
        key: 'qr',
        node: (
          <Link to="/audience" className="face-join">
            <QRCode value={`${origin}/auctions`} size={96} label="QR code that opens the live auctions page" />
            <div>
              <span className="eyebrow">Scan to join</span>
              <p>Point a phone camera here to open the floor.</p>
            </div>
          </Link>
        ),
      },
      {
        key: 'projector',
        node: (
          <Link to="/audience" className="face-join">
            <span className="face-format-icon">
              <Projector size={22} />
            </span>
            <div>
              <span className="eyebrow">Audience mode</span>
              <p>Put the floor on a projector. Huge price, live countdown, instant updates.</p>
            </div>
          </Link>
        ),
      },
      {
        key: 'locks',
        node: (
          <div className="face-join">
            <span className="face-format-icon">
              <ShieldCheck size={22} />
            </span>
            <div>
              <span className="eyebrow">Race-safe</span>
              <p>
                <span className="mono">{stats.engine.lockAcquisitions.toLocaleString()}</span> bids passed a per-lot lock, with{' '}
                <span className="mono">{stats.engine.conflicts}</span> write collisions.
              </p>
            </div>
          </div>
        ),
      },
    ];
    return { feature, latest, pulse, causes, formats, join };
  }, [stats, now, origin]);

  return (
    <div
      className="collage-wrap"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setHovered(false);
      }}
    >
      <div className="collage">
        <Tile className="tile-feature" faces={faces.feature} step={step} variant="slide" delay={0} label="Featured live lot" />
        <Tile className="tile-latest" faces={faces.latest} step={step} variant="rise" delay={0.08} label="Latest bids" />
        <Tile className="tile-pulse" faces={faces.pulse} step={step} variant="flip" delay={0.16} label="Live numbers" />
        <Tile className="tile-cause" faces={faces.causes} step={step} variant="blur" delay={0.24} label="Fundraising progress" />
        <Tile className="tile-format" faces={faces.formats} step={step} variant="zoom" delay={0.32} label="Auction formats" />
        <Tile className="tile-join" faces={faces.join} step={step} variant="slide" delay={0.4} label="Join and audience mode" />
      </div>
      <div className="collage-controls">
        <span className="collage-progress" aria-hidden>
          {running && <motion.span key={step} initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 2, ease: 'linear' }} />}
        </span>
        <button type="button" className="icon-btn" onClick={() => setPaused((p) => !p)} aria-pressed={paused} aria-label={paused ? 'Resume the live collage' : 'Pause the live collage'}>
          {paused ? <Play size={15} /> : <Pause size={15} />}
        </button>
      </div>
    </div>
  );
}
