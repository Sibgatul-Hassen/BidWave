import { Lock, Users } from 'lucide-react';
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import type { PointerEvent } from 'react';
import { Link } from 'react-router';
import type { Lot } from '../lib/types.ts';
import { AnimatedMoney, Countdown, Flash, StatusPill, StrategyBadge } from './Live.tsx';
import { LotArt } from './LotArt.tsx';

export function priceLabel(lot: Lot): string {
  if (lot.status === 'CLOSED') return lot.winnerId ? 'Sold for' : 'Closed';
  if (lot.strategy === 'DUTCH') return 'Asking now';
  if (lot.strategy === 'SEALED') return 'Sealed bids';
  return lot.bidCount > 0 ? 'Current bid' : 'Starting at';
}

export function displayPrice(lot: Lot): number | null {
  if (lot.status === 'CLOSED') return lot.finalCents;
  return lot.currentCents;
}

/** A lot card with a subtle 3D tilt and glare that follow the pointer. */
export function LotCard({ lot, index = 0 }: { lot: Lot; index?: number }) {
  const reduce = useReducedMotion();
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const rotateX = useSpring(useTransform(py, [0, 1], [7, -7]), { stiffness: 220, damping: 20 });
  const rotateY = useSpring(useTransform(px, [0, 1], [-9, 9]), { stiffness: 220, damping: 20 });
  const glareX = useTransform(px, (v) => `${v * 100}%`);
  const glareY = useTransform(py, (v) => `${v * 100}%`);

  const onMove = (e: PointerEvent<HTMLElement>) => {
    if (reduce || e.pointerType === 'touch') return;
    const r = e.currentTarget.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width);
    py.set((e.clientY - r.top) / r.height);
  };
  const onLeave = () => {
    px.set(0.5);
    py.set(0.5);
  };

  const price = displayPrice(lot);
  const hidden = lot.strategy === 'SEALED' && lot.status !== 'CLOSED';

  return (
    <motion.article
      className={`lot-card status-${lot.status.toLowerCase()}`}
      style={reduce ? undefined : { rotateX, rotateY, transformPerspective: 1000 }}
      onPointerMove={onMove}
      onPointerLeave={onLeave}
      initial={{ opacity: 0, y: 28 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.55, delay: Math.min(index, 8) * 0.05, ease: [0.22, 1, 0.36, 1] }}
      layout
    >
      <Link to={`/lots/${lot.id}`} className="lot-card-link">
        <div className="lot-card-art">
          <LotArt seed={lot.artSeed} variant={lot.id} />
          <div className="lot-card-badges">
            <StatusPill lot={lot} />
            <StrategyBadge strategy={lot.strategy} label={lot.strategyLabel} />
          </div>
          <span className="lot-card-category">{lot.category}</span>
        </div>
        <div className="lot-card-body">
          {lot.eventTitle && <span className="lot-card-event">{lot.eventTitle}</span>}
          <h3 className="lot-card-title">{lot.title}</h3>
          <div className="lot-card-price">
            <div className="stack gap-4">
              <span className="label">{priceLabel(lot)}</span>
              {hidden ? (
                <span className="sealed-price">
                  <Lock size={15} /> <span>{lot.bidCount} sealed</span>
                </span>
              ) : (
                <Flash value={price}>
                  <AnimatedMoney cents={price} className="price" />
                </Flash>
              )}
            </div>
            <Countdown lot={lot} />
          </div>
          <div className="lot-card-meta">
            <span className="row gap-4">
              <Users size={14} /> {lot.bidCount} {lot.bidCount === 1 ? 'bid' : 'bids'}
            </span>
            <span className="lot-card-leader">
              {lot.status === 'CLOSED'
                ? lot.winnerName
                  ? `Won by ${lot.winnerName}`
                  : 'No winner'
                : lot.leaderName
                  ? `Leading: ${lot.leaderName}`
                  : hidden
                    ? 'Highest bid hidden'
                    : 'No bids yet'}
            </span>
          </div>
        </div>
      </Link>
      {!reduce && <motion.span className="lot-card-glare" style={{ '--gx': glareX, '--gy': glareY } as never} aria-hidden />}
    </motion.article>
  );
}
