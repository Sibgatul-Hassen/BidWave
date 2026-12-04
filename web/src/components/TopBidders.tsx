import { Trophy } from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { formatMoney } from '../lib/format.ts';
import { useLive, useRefetch } from '../lib/realtime.ts';

interface Bidder {
  name: string;
  wins: number;
  totalCents: number;
  bids: number;
}

/** "Hall of fame" card for the lobby: the people (never the demo bots) who have won the most. Refreshes when a lot closes. */
export function TopBidders({ limit = 4 }: { limit?: number }) {
  const [bidders, setBidders] = useState<Bidder[] | null>(null);
  const load = useCallback(() => {
    api<{ bidders: Bidder[] }>('/leaderboard')
      .then((r) => setBidders(r.bidders.filter((b) => b.wins > 0 || b.bids > 0).slice(0, limit)))
      .catch(() => setBidders([]));
  }, [limit]);
  useEffect(load, [load]);
  useRefetch(load);
  useLive(['global'], (m) => {
    if (m.type === 'LOT_CLOSED') load();
  });

  return (
    <div className="event-chip panel top-bidders accent-gold">
      <div className="row between gap-8">
        <strong className="row gap-8">
          <Trophy size={16} className="top-bidders-icon" /> Top bidders
        </strong>
        <span className="pill">by wins</span>
      </div>
      {bidders === null ? (
        <div className="skeleton" style={{ height: 72 }} />
      ) : bidders.length === 0 ? (
        <span className="subtle">The first win puts someone here.</span>
      ) : (
        <ol className="top-bidders-list">
          {bidders.map((b, i) => (
            <motion.li key={b.name} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }}>
              <span className={`top-rank mono rank-${i + 1}`}>{i + 1}</span>
              <span className="top-name">{b.name}</span>
              <span className="top-meta mono">
                {b.wins} {b.wins === 1 ? 'win' : 'wins'} · {formatMoney(b.totalCents)}
              </span>
            </motion.li>
          ))}
        </ol>
      )}
    </div>
  );
}
