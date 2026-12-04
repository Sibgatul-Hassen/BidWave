import { Lock, TrendingDown, TrendingUp } from 'lucide-react';
import { animate, AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNow } from '../lib/clock.ts';
import { formatMoney, formatRemaining, percent } from '../lib/format.ts';
import type { AuctionEvent, Lot, StrategyType } from '../lib/types.ts';

/** Money that counts up or down to its new value instead of snapping. */
export function AnimatedMoney({ cents, className }: { cents: number | null; className?: string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(cents);
  const from = useRef(cents);
  useEffect(() => {
    if (cents == null || from.current == null || reduce) {
      setShown(cents);
      from.current = cents;
      return;
    }
    const controls = animate(from.current, cents, {
      duration: 0.7,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (v) => setShown(Math.round(v)),
    });
    from.current = cents;
    return () => controls.stop();
  }, [cents, reduce]);
  return <span className={`mono ${className ?? ''}`}>{formatMoney(shown)}</span>;
}

export function AnimatedCount({ value, className, format = (n: number) => n.toLocaleString() }: { value: number; className?: string; format?: (n: number) => string }) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (reduce) {
      setShown(value);
      from.current = value;
      return;
    }
    const controls = animate(from.current, value, { duration: 1.1, ease: [0.22, 1, 0.36, 1], onUpdate: (v) => setShown(Math.round(v)) });
    from.current = value;
    return () => controls.stop();
  }, [value, reduce]);
  return <span className={className}>{format(shown)}</span>;
}

/** Wraps a value and flashes a warm glow behind it whenever it changes. */
export function Flash({ value, children, tone = 'flare' }: { value: unknown; children: ReactNode; tone?: 'flare' | 'mint' }) {
  const first = useRef(true);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setTick((t) => t + 1);
  }, [value]);
  return (
    <span className="flash">
      {tick > 0 && <motion.span key={tick} className={`flash-bg flash-${tone}`} initial={{ opacity: 0.9, scale: 0.9 }} animate={{ opacity: 0, scale: 1.25 }} transition={{ duration: 1.1, ease: 'easeOut' }} />}
      <motion.span key={`v${tick}`} className="flash-value" initial={tick ? { y: -6, opacity: 0.4 } : false} animate={{ y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 26 }}>
        {children}
      </motion.span>
    </span>
  );
}

/** Live countdown that turns urgent in the final seconds and visibly pops when anti-sniping extends it. */
export function Countdown({ lot, className = '', showLabel = true }: { lot: Pick<Lot, 'status' | 'startsAt' | 'endsAt'>; className?: string; showLabel?: boolean }) {
  const now = useNow(250);
  const lastEnd = useRef(lot.endsAt);
  const [bump, setBump] = useState<number | null>(null);
  useEffect(() => {
    if (lot.endsAt > lastEnd.current + 1000) {
      setBump(lot.endsAt - lastEnd.current);
      const t = window.setTimeout(() => setBump(null), 2600);
      lastEnd.current = lot.endsAt;
      return () => window.clearTimeout(t);
    }
    lastEnd.current = lot.endsAt;
  }, [lot.endsAt]);

  if (lot.status === 'CLOSED') return <span className={`countdown is-closed ${className}`}>Closed</span>;
  if (lot.status === 'SCHEDULED' || now < lot.startsAt) {
    return (
      <span className={`countdown is-upcoming ${className}`}>
        {showLabel && <span className="countdown-label">Opens in </span>}
        <span className="mono">{formatRemaining(lot.startsAt - now)}</span>
      </span>
    );
  }
  const remaining = lot.endsAt - now;
  const state = remaining <= 10_000 ? 'is-urgent' : remaining <= 120_000 ? 'is-soon' : '';
  return (
    <span className={`countdown ${state} ${className}`}>
      {showLabel && <span className="countdown-label">{remaining > 0 ? 'Ends in ' : 'Closing'}</span>}
      <span className="mono">{remaining > 0 ? formatRemaining(remaining) : '…'}</span>
      <AnimatePresence>
        {bump && (
          <motion.span className="countdown-bump mono" initial={{ opacity: 0, y: 8, scale: 0.6 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }}>
            +{Math.round(bump / 1000)}s
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** Circular countdown for the lot page and the audience screen. */
export function CountdownRing({ lot, size = 132 }: { lot: Pick<Lot, 'status' | 'startsAt' | 'endsAt' | 'originalEndsAt'>; size?: number }) {
  const now = useNow(200);
  const total = Math.max(1, lot.endsAt - lot.startsAt);
  const remaining = Math.max(0, lot.endsAt - now);
  const frac = lot.status === 'CLOSED' ? 0 : Math.min(1, remaining / total);
  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const urgent = lot.status === 'ACTIVE' && remaining <= 10_000;
  return (
    <div className={`ring ${urgent ? 'is-urgent' : ''}`} style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" aria-hidden>
        <circle cx="60" cy="60" r={radius} className="ring-track" />
        <motion.circle
          cx="60"
          cy="60"
          r={radius}
          className="ring-progress"
          strokeDasharray={circumference}
          animate={{ strokeDashoffset: circumference * (1 - frac) }}
          transition={{ duration: 0.25, ease: 'linear' }}
        />
      </svg>
      <div className="ring-center">
        <Countdown lot={lot} showLabel={false} />
        <span className="ring-caption">{lot.status === 'CLOSED' ? 'final' : lot.status === 'SCHEDULED' ? 'to open' : 'remaining'}</span>
      </div>
    </div>
  );
}

const STRATEGY_ICON = { ENGLISH: TrendingUp, DUTCH: TrendingDown, SEALED: Lock } as const;

export function StrategyBadge({ strategy, label }: { strategy: StrategyType; label?: string }) {
  const Icon = STRATEGY_ICON[strategy];
  return (
    <span className={`pill pill-strategy strategy-${strategy.toLowerCase()}`}>
      <Icon size={12} strokeWidth={2.6} />
      {label ?? strategy.charAt(0) + strategy.slice(1).toLowerCase()}
    </span>
  );
}

export function StatusPill({ lot }: { lot: Pick<Lot, 'status' | 'endsAt' | 'startsAt' | 'winnerId' | 'withdrawn'> }) {
  const now = useNow(1000);
  if (lot.status === 'CLOSED') {
    if (lot.withdrawn) return <span className="pill pill-closed">Withdrawn</span>;
    return lot.winnerId ? <span className="pill pill-sold">Sold</span> : <span className="pill pill-closed">Unsold</span>;
  }
  if (lot.status === 'SCHEDULED' || now < lot.startsAt) return <span className="pill pill-upcoming">Upcoming</span>;
  if (lot.endsAt - now <= 120_000) {
    return (
      <span className="pill pill-soon">
        <span className="dot dot-live" style={{ color: 'var(--gold)' }} />
        Closing soon
      </span>
    );
  }
  return (
    <span className="pill pill-live">
      <span className="dot dot-live" />
      Live
    </span>
  );
}

/** Fundraising progress: money raised (solid) plus current high bids still in play (striped). */
export function CauseProgress({ event, compact = false }: { event: AuctionEvent; compact?: boolean }) {
  const raised = percent(event.raisedCents, event.goalCents);
  const inPlay = Math.min(100 - raised, percent(event.inPlayCents, event.goalCents));
  return (
    <div className={`cause ${compact ? 'is-compact' : ''}`}>
      <div className="cause-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(raised)} aria-label={`${Math.round(raised)}% of goal ${event.practice ? 'reached in play money' : 'raised'}`}>
        <motion.span className="cause-raised" initial={{ width: 0 }} animate={{ width: `${raised}%` }} transition={{ duration: 1.2, ease: [0.22, 1, 0.36, 1] }} />
        <motion.span className="cause-inplay" initial={{ width: 0 }} animate={{ width: `${inPlay}%` }} transition={{ duration: 1.2, delay: 0.15, ease: [0.22, 1, 0.36, 1] }} />
      </div>
      <div className="cause-legend">
        <span>
          <AnimatedMoney cents={event.raisedCents} className="cause-amount" /> {event.practice ? 'play money' : 'raised'}
          {!compact && event.inPlayCents > 0 && (
            <span className="subtle">
              {' '}
              · <span className="mono">{formatMoney(event.inPlayCents)}</span> in live bids
            </span>
          )}
        </span>
        <span className="subtle">
          of <span className="mono">{formatMoney(event.goalCents)}</span>
        </span>
      </div>
    </div>
  );
}
