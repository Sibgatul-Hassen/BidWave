import { ArrowUpRight, Heart, Lock, Trophy, TrendingUp, Zap } from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react';
import { Link, Navigate } from 'react-router';
import { AnimatedCount, Countdown, StrategyBadge } from '../components/Live.tsx';
import { LotArt } from '../components/LotArt.tsx';
import { Page } from '../components/Page.tsx';
import { api } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useNow } from '../lib/clock.ts';
import { formatMoney, timeAgo } from '../lib/format.ts';
import { lotFromMessage, useLive, useRefetch } from '../lib/realtime.ts';
import type { Lot, User } from '../lib/types.ts';

type MyLot = Lot & { myBestCents?: number };
interface Overview {
  user: User;
  leading: MyLot[];
  outbid: MyLot[];
  won: MyLot[];
  sealed: MyLot[];
  watching: Lot[];
  recentBids: { id: number; lotId: number; lotTitle: string; amountCents: number; placedAt: number; accepted: boolean; reason: string | null }[];
}

const REASONS: Record<string, string> = {
  TOO_LOW: 'Below the minimum',
  INVALID: 'Already leading',
  NOT_ACTIVE: 'Lot not open',
  TOO_FAST: 'Throttled (too fast)',
  CONFLICT: 'Price moved',
  SELF_BID: 'Own lot',
};

function MiniLot({ lot, tone, cta }: { lot: MyLot; tone: string; cta?: string }) {
  return (
    <motion.div layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
      <Link to={`/lots/${lot.id}`} className={`mini-lot tone-${tone}`}>
        <span className="mini-art">
          <LotArt seed={lot.artSeed} variant={lot.id} />
        </span>
        <span className="mini-body">
          <strong>{lot.title}</strong>
          <span className="row gap-8 wrap">
            <StrategyBadge strategy={lot.strategy} label={lot.strategyLabel} />
            {lot.status !== 'CLOSED' && <Countdown lot={lot} />}
          </span>
        </span>
        <span className="mini-price">
          <span className="label">{lot.status === 'CLOSED' ? 'Won for' : lot.strategy === 'SEALED' ? 'Your bid' : 'Now'}</span>
          <span className="mono">{formatMoney(lot.status === 'CLOSED' ? lot.finalCents : lot.strategy === 'SEALED' ? lot.myBestCents : lot.currentCents)}</span>
          {lot.myBestCents != null && lot.strategy === 'ENGLISH' && lot.status !== 'CLOSED' && <span className="subtle">yours {formatMoney(lot.myBestCents)}</span>}
        </span>
        {cta && (
          <span className="mini-cta">
            {cta} <ArrowUpRight size={14} />
          </span>
        )}
      </Link>
    </motion.div>
  );
}

function Section({ title, icon: Icon, tone, lots, empty, cta }: { title: string; icon: ComponentType<{ size?: number }>; tone: string; lots: MyLot[]; empty: string; cta?: string }) {
  return (
    <section className="panel panel-pad account-section">
      <h2 className={`account-title tone-${tone}`}>
        <Icon size={18} /> {title} <span className="mono subtle">{lots.length}</span>
      </h2>
      {lots.length ? (
        <div className="stack gap-8">
          {lots.map((l) => (
            <MiniLot key={l.id} lot={l} tone={tone} cta={cta} />
          ))}
        </div>
      ) : (
        <p className="subtle">{empty}</p>
      )}
    </section>
  );
}

export default function Account() {
  const { user, ready } = useAuth();
  const [data, setData] = useState<Overview | null>(null);
  const now = useNow(10_000);
  const timer = useRef<number | null>(null);

  const load = useCallback(() => {
    api<Overview>('/me/overview')
      .then(setData)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (user) load();
  }, [user, load]);

  useRefetch(load);
  // Debounced refresh whenever something happens to a lot this bidder is involved in.
  useLive(['global'], (m) => {
    const lot = lotFromMessage(m);
    if (!data || !lot) return;
    const id = lot.id;
    const involved = [...data.leading, ...data.outbid, ...data.sealed, ...data.watching].some((l) => l.id === id);
    if (!involved) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(load, 600);
  });

  if (ready && !user) return <Navigate to="/login?next=/account" replace />;
  const wonTotal = data?.won.reduce((s, l) => s + (l.finalCents ?? 0), 0) ?? 0;

  return (
    <Page title="Your bids">
      <div className="container">
        <header className="page-head row between wrap gap-16">
          <div>
            <span className="eyebrow">Your paddle</span>
            <h1 className="display display-l">
              Hi, <em>{user?.displayName}</em>
            </h1>
          </div>
          {user && (
            <span className="pill" title="Trust score drops if fraud checks flag your account">
              Trust score <span className="mono">{user.trustScore}</span>
            </span>
          )}
        </header>

        <div className="kpi-grid">
          {[
            { label: 'Leading', value: data?.leading.length ?? 0, tone: 'mint', icon: TrendingUp },
            { label: 'Outbid', value: data?.outbid.length ?? 0, tone: 'flare', icon: Zap },
            { label: 'Won', value: data?.won.length ?? 0, tone: 'gold', icon: Trophy, sub: formatMoney(wonTotal) },
            { label: 'Watching', value: data?.watching.length ?? 0, tone: 'sky', icon: Heart },
          ].map((k, i) => (
            <motion.div key={k.label} className={`kpi panel tone-${k.tone}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}>
              <span className="kpi-label">
                <k.icon size={15} /> {k.label}
              </span>
              <AnimatedCount value={k.value} className="kpi-value mono" />
              {k.sub && <span className="kpi-sub mono">{k.sub} total</span>}
            </motion.div>
          ))}
        </div>

        {data && (
          <div className="account-grid">
            <Section title="Outbid: raise your paddle" icon={Zap} tone="flare" lots={data.outbid} empty="Nobody has outbid you. Nice." cta="Raise" />
            <Section title="You are leading" icon={TrendingUp} tone="mint" lots={data.leading} empty="You are not leading any lots yet." />
            <Section title="Sealed bids" icon={Lock} tone="sky" lots={data.sealed} empty="No sealed bids placed." />
            <Section title="Won" icon={Trophy} tone="gold" lots={data.won} empty="Your wins will appear here." />
            <Section title="Watching" icon={Heart} tone="sky" lots={data.watching} empty="Tap Watch on any lot to keep an eye on it." />
            <section className="panel panel-pad account-section account-history">
              <h2 className="account-title">Recent activity</h2>
              {data.recentBids.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Lot</th>
                        <th>Amount</th>
                        <th>Result</th>
                        <th>When</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentBids.map((b) => (
                        <tr key={b.id}>
                          <td>
                            <Link to={`/lots/${b.lotId}`} className="link">
                              {b.lotTitle}
                            </Link>
                          </td>
                          <td className="mono">{formatMoney(b.amountCents)}</td>
                          <td>{b.accepted ? <span className="pill pill-sold">Accepted</span> : <span className="pill pill-closed">{REASONS[b.reason ?? ''] ?? 'Rejected'}</span>}</td>
                          <td className="subtle">{timeAgo(b.placedAt, now)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="subtle">No bids yet. The live floor is a click away.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </Page>
  );
}
