import { Lock } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Link } from 'react-router';
import { useNow } from '../lib/clock.ts';
import { formatMoney, timeAgo } from '../lib/format.ts';
import type { Activity, PublicBid, Standing } from '../lib/types.ts';

type FeedItem = Activity | (PublicBid & { lotTitle?: string; sealed?: boolean });

export function ActivityFeed({ items, showLot = false, highlightName }: { items: FeedItem[]; showLot?: boolean; highlightName?: string }) {
  const now = useNow(5000);
  if (items.length === 0) return <p className="subtle feed-empty">No bids yet. Be the first.</p>;
  return (
    <ol className="feed">
      <AnimatePresence initial={false}>
        {items.map((item, i) => {
          const sealed = ('sealed' in item && item.sealed) || item.amountCents === null;
          const mine = !!highlightName && item.bidderName === highlightName;
          return (
            <motion.li
              key={item.id}
              className={`feed-item ${i === 0 ? 'is-latest' : ''} ${mine ? 'is-mine' : ''}`}
              initial={{ opacity: 0, x: -18, height: 0 }}
              animate={{ opacity: 1, x: 0, height: 'auto' }}
              exit={{ opacity: 0 }}
              transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            >
              <span className="feed-dot" aria-hidden />
              <div className="feed-main">
                <span className="feed-who">{sealed ? 'A sealed bid' : item.bidderName}</span>
                {showLot && 'lotTitle' in item && item.lotTitle && (
                  <Link to={`/lots/${item.lotId}`} className="feed-lot">
                    {item.lotTitle}
                  </Link>
                )}
              </div>
              <span className="feed-amount mono">{sealed ? <Lock size={14} aria-label="hidden amount" /> : formatMoney(item.amountCents)}</span>
              <span className="feed-time">{timeAgo(item.placedAt, now)}</span>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ol>
  );
}

export function Leaderboard({ standings, meId }: { standings: Standing[] | null; meId?: number }) {
  if (standings === null) {
    return (
      <div className="leader-hidden">
        <Lock size={18} />
        <span>Sealed: the ranking is revealed when the lot closes.</span>
      </div>
    );
  }
  if (standings.length === 0) return <p className="subtle feed-empty">The leaderboard fills up as bids arrive.</p>;
  return (
    <ol className="leaders">
      <AnimatePresence initial={false}>
        {standings.map((s) => (
          <motion.li
            key={s.bidderId}
            layout
            className={`leader rank-${s.rank} ${s.bidderId === meId ? 'is-me' : ''}`}
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          >
            <span className="leader-rank mono">{s.rank}</span>
            <span className="leader-name">
              {s.name}
              {s.bidderId === meId && <span className="leader-you">you</span>}
            </span>
            <span className="leader-amount mono">{formatMoney(s.amountCents)}</span>
          </motion.li>
        ))}
      </AnimatePresence>
    </ol>
  );
}
