import { CircleCheck, CircleX, Cpu, FlaskConical, Gavel, Lock, Play, Projector, ShieldCheck, Users, Zap } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { AnimatedCount, AnimatedMoney } from '../components/Live.tsx';
import { Page } from '../components/Page.tsx';
import { useToast } from '../components/Toasts.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { useNow } from '../lib/clock.ts';
import { clockTime, formatMoney, timeAgo } from '../lib/format.ts';
import type { Lot } from '../lib/types.ts';

interface Overview {
  now: number;
  kpis: Record<'users' | 'bidders' | 'sellers' | 'events' | 'liveLots' | 'closedLots' | 'acceptedBids' | 'rejectedBids' | 'raisedCents' | 'volumeCents' | 'openFlags' | 'sockets', number>;
  engine: {
    executor: { concurrency: number; capacity: number; active: number; queued: number; peakActive: number; peakQueued: number; completed: number; failed: number; rejected: number };
    locks: { activeKeys: number; acquisitions: number; contended: number; peakQueueDepth: number };
    bids: { accepted: number; rejected: number; conflicts: number; extensions: number };
  };
  busiestLot: Lot | null;
  bidsPerFiveMinutes: { at: number; count: number }[];
}
interface Flag {
  id: number;
  kind: 'VELOCITY' | 'SELF_BID' | 'SHILL_SELLER' | 'SHILL_PAIR';
  detail: string;
  ts: number;
  resolved: boolean;
  user: { id: number; username: string; name: string; trustScore: number };
  lot: { id: number; title: string } | null;
}
interface LabResult {
  mode: 'NAIVE' | 'VERSION_ONLY' | 'SAFE';
  title: string;
  description: string;
  attempts: number;
  accepted: number;
  rejectedTooLow: number;
  conflicts: number;
  finalPriceCents: number;
  highestAcceptedCents: number;
  lostUpdates: number;
  priceRegressions: number;
  storedAccepted: number;
  consistent: boolean;
  durationMs: number;
}

const FLAG_LABEL: Record<Flag['kind'], string> = {
  VELOCITY: 'Bid burst',
  SELF_BID: 'Self-bidding',
  SHILL_SELLER: 'Shill: seller affinity',
  SHILL_PAIR: 'Shill: bidding pair',
};

const BAR = '#f2683a'; // validated: inside the dark-mode lightness band, ≥3:1 on the chart surface

/** Bids per 5-minute bucket over the last hour. Single series, so no legend: the title names it. */
function VolumeChart({ data, now }: { data: Overview['bidsPerFiveMinutes']; now: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const buckets = useMemo(() => {
    const end = Math.floor(now / 300_000) * 300_000;
    return Array.from({ length: 12 }, (_, i) => {
      const at = end - (11 - i) * 300_000;
      return { at, count: data.find((d) => d.at === at)?.count ?? 0 };
    });
  }, [data, now]);
  const max = Math.max(4, ...buckets.map((b) => b.count));
  const niceMax = Math.ceil(max / 4) * 4;
  const W = 600;
  const H = 200;
  const pad = { l: 34, r: 8, t: 12, b: 26 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const slot = plotW / buckets.length;
  const barW = Math.max(6, slot - 10);
  const y = (v: number) => pad.t + plotH - (v / niceMax) * plotH;

  return (
    <div className="chart">
      <div className="row between chart-head">
        <h3 className="chart-title">Accepted bids per 5 minutes, last hour</h3>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => setAsTable((t) => !t)} aria-pressed={asTable}>
          {asTable ? 'Chart' : 'Table'}
        </button>
      </div>
      {asTable ? (
        <table className="table">
          <thead>
            <tr>
              <th>Window</th>
              <th>Bids</th>
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.at}>
                <td className="mono">
                  {clockTime(b.at)}–{clockTime(b.at + 300_000)}
                </td>
                <td className="mono">{b.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="chart-plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Bar chart of accepted bids per 5 minutes. Peak ${Math.max(...buckets.map((b) => b.count))} bids.`}>
            {[0, 0.5, 1].map((f) => (
              <g key={f}>
                <line x1={pad.l} x2={W - pad.r} y1={y(niceMax * f)} y2={y(niceMax * f)} className="chart-grid" />
                <text x={pad.l - 8} y={y(niceMax * f) + 4} textAnchor="end" className="chart-axis">
                  {Math.round(niceMax * f)}
                </text>
              </g>
            ))}
            {buckets.map((b, i) => {
              const x = pad.l + i * slot + (slot - barW) / 2;
              const top = y(b.count);
              const h = pad.t + plotH - top;
              const r = Math.min(4, h, barW / 2);
              const d = h <= 0 ? '' : `M${x} ${pad.t + plotH} V${top + r} Q${x} ${top} ${x + r} ${top} H${x + barW - r} Q${x + barW} ${top} ${x + barW} ${top + r} V${pad.t + plotH} Z`;
              return (
                <g key={b.at}>
                  {d && <motion.path d={d} fill={BAR} opacity={hover === null || hover === i ? 1 : 0.45} initial={{ opacity: 0 }} animate={{ opacity: hover === null || hover === i ? 1 : 0.45 }} />}
                  {i % 3 === 2 && (
                    <text x={x + barW / 2} y={H - 6} textAnchor="middle" className="chart-axis">
                      {clockTime(b.at + 300_000)}
                    </text>
                  )}
                  <rect
                    x={pad.l + i * slot}
                    y={pad.t}
                    width={slot}
                    height={plotH}
                    fill="transparent"
                    onPointerEnter={() => setHover(i)}
                    onPointerLeave={() => setHover(null)}
                    aria-hidden
                  />
                </g>
              );
            })}
            <line x1={pad.l} x2={W - pad.r} y1={pad.t + plotH} y2={pad.t + plotH} className="chart-baseline" />
          </svg>
          {hover !== null && (
            <div className="chart-tip" style={{ left: `${((pad.l + hover * slot + slot / 2) / W) * 100}%`, top: `${(y(buckets[hover]!.count) / H) * 100}%` }}>
              <span className="mono">
                {clockTime(buckets[hover]!.at)}–{clockTime(buckets[hover]!.at + 300_000)}
              </span>
              <strong className="mono">{buckets[hover]!.count} bids</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LabCard({ r, index }: { r: LabResult; index: number }) {
  return (
    <motion.article
      className={`lab-card panel ${r.consistent ? 'is-ok' : 'is-bad'}`}
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.12, duration: 0.5 }}
    >
      <span className={`lab-status ${r.consistent ? 'ok' : 'bad'}`}>
        {r.consistent ? <CircleCheck size={16} /> : <CircleX size={16} />}
        {r.consistent ? 'Consistent' : 'Data corrupted'}
      </span>
      <h3>{r.title}</h3>
      <p className="subtle">{r.description}</p>
      <div className="lab-hero">
        <AnimatedCount value={r.lostUpdates} className="mono lab-hero-value" />
        <span>lost updates</span>
      </div>
      <dl className="lab-rows">
        <div>
          <dt>Accepted</dt>
          <dd className="mono">
            {r.accepted} / {r.attempts}
          </dd>
        </div>
        <div>
          <dt>Price went backwards</dt>
          <dd className="mono">{r.priceRegressions}</dd>
        </div>
        <div>
          <dt>Bounced as conflicts</dt>
          <dd className="mono">{r.conflicts}</dd>
        </div>
        <div>
          <dt>Final vs highest accepted</dt>
          <dd className="mono">
            {formatMoney(r.finalPriceCents)} / {formatMoney(r.highestAcceptedCents)}
          </dd>
        </div>
        <div>
          <dt>Run time</dt>
          <dd className="mono">{r.durationMs} ms</dd>
        </div>
      </dl>
    </motion.article>
  );
}

export default function Admin() {
  const { user, ready } = useAuth();
  const toast = useToast();
  const now = useNow(5000);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [audit, setAudit] = useState<{ id: number; ts: number; action: string; detail: string; name: string | null }[]>([]);
  const [people, setPeople] = useState<{ id: number; username: string; name: string; role: string }[]>([]);
  const [lab, setLab] = useState<LabResult[] | null>(null);
  const [labForm, setLabForm] = useState({ bidders: 40, bidsPerBidder: 5, latencyMs: 6 });
  const [labBusy, setLabBusy] = useState(false);

  const isAdmin = user?.role === 'ADMIN';
  const refresh = useCallback(() => {
    api<Overview>('/admin/overview').then(setOverview).catch(() => {});
    api<{ flags: Flag[] }>(`/admin/flags${showAll ? '?status=all' : ''}`)
      .then((r) => setFlags(r.flags))
      .catch(() => {});
    api<{ people: typeof people }>('/admin/people')
      .then((r) => setPeople(r.people))
      .catch(() => {});
    api<{ entries: typeof audit }>('/admin/audit?limit=40')
      .then((r) => setAudit(r.entries))
      .catch(() => {});
  }, [showAll]);

  useEffect(() => {
    if (!isAdmin) return;
    refresh();
    const id = window.setInterval(refresh, 5000);
    return () => window.clearInterval(id);
  }, [isAdmin, refresh]);

  if (ready && !user) return <Navigate to="/login?next=/admin" replace />;
  if (ready && user && !isAdmin) {
    return (
      <Page title="Admin">
        <div className="container">
          <div className="empty">
            <strong>The admin console is for administrators.</strong>
          </div>
        </div>
      </Page>
    );
  }

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast({ tone: 'success', title: ok });
      refresh();
    } catch (e) {
      toast({ tone: 'error', title: 'That did not work', body: e instanceof ApiError ? e.message : undefined });
    }
  };

  const runLab = async () => {
    setLabBusy(true);
    setLab(null);
    try {
      const r = await api<{ results: LabResult[] }>('/admin/lab', { method: 'POST', body: labForm });
      setLab(r.results);
      refresh();
    } catch (e) {
      toast({ tone: 'error', title: 'Lab run failed', body: e instanceof ApiError ? e.message : undefined });
    } finally {
      setLabBusy(false);
    }
  };

  const k = overview?.kpis;
  const e = overview?.engine;
  const contention = e && e.locks.acquisitions ? Math.round((e.locks.contended / e.locks.acquisitions) * 100) : 0;

  return (
    <Page title="Admin console">
      <div className="container">
        <header className="page-head row between wrap gap-16">
          <div>
            <span className="eyebrow">Admin console</span>
            <h1 className="display display-l">
              The house, <em>live</em>
            </h1>
          </div>
          <div className="row gap-8 wrap">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => act(() => api('/admin/showcase', { method: 'POST', body: { durationSeconds: 90 } }), 'Showcase lot is live for 90 seconds')}
            >
              <Play size={16} /> Start a 90-second showcase lot
            </button>
            <Link to="/audience" className="btn btn-ghost">
              <Projector size={16} /> Audience screen
            </Link>
          </div>
        </header>

        <div className="kpi-grid">
          {[
            { label: 'Raised (closed lots)', node: <AnimatedMoney cents={k?.raisedCents ?? 0} />, tone: 'mint', icon: ShieldCheck },
            { label: 'Bid volume', node: <AnimatedMoney cents={k?.volumeCents ?? 0} />, tone: 'flare', icon: Gavel },
            { label: 'Accepted bids', node: <AnimatedCount value={k?.acceptedBids ?? 0} />, tone: 'mint', icon: Zap },
            { label: 'Rejected attempts', node: <AnimatedCount value={k?.rejectedBids ?? 0} />, tone: 'sky', icon: CircleX },
            { label: 'Live lots', node: <AnimatedCount value={k?.liveLots ?? 0} />, tone: 'flare', icon: Gavel },
            { label: 'People', node: <AnimatedCount value={k?.users ?? 0} />, tone: 'sky', icon: Users, sub: k ? `${k.bidders} bidders · ${k.sellers} sellers` : undefined },
            { label: 'Open fraud flags', node: <AnimatedCount value={k?.openFlags ?? 0} />, tone: 'gold', icon: ShieldCheck },
            { label: 'Live connections', node: <AnimatedCount value={k?.sockets ?? 0} />, tone: 'mint', icon: Zap },
          ].map((item, i) => (
            <motion.div key={item.label} className={`kpi panel tone-${item.tone}`} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}>
              <span className="kpi-label">
                <item.icon size={15} /> {item.label}
              </span>
              <span className="kpi-value mono">{item.node}</span>
              {item.sub && <span className="kpi-sub">{item.sub}</span>}
            </motion.div>
          ))}
        </div>

        <div className="admin-grid">
          <section className="panel panel-pad">
            <h2 className="admin-title">
              <Cpu size={18} /> Bid engine
            </h2>
            {e ? (
              <div className="engine">
                <div className="engine-block">
                  <span className="eyebrow">Bounded worker pool</span>
                  <div className="engine-meter">
                    <span style={{ width: `${(e.executor.active / e.executor.concurrency) * 100}%` }} />
                  </div>
                  <dl>
                    <div><dt>In flight</dt><dd className="mono">{e.executor.active} / {e.executor.concurrency}</dd></div>
                    <div><dt>Queued</dt><dd className="mono">{e.executor.queued} / {e.executor.capacity}</dd></div>
                    <div><dt>Peak in flight</dt><dd className="mono">{e.executor.peakActive}</dd></div>
                    <div><dt>Completed</dt><dd className="mono">{e.executor.completed.toLocaleString()}</dd></div>
                    <div><dt>Turned away (503)</dt><dd className="mono">{e.executor.rejected}</dd></div>
                  </dl>
                </div>
                <div className="engine-block">
                  <span className="eyebrow">Per-lot locks</span>
                  <dl>
                    <div><dt>Acquisitions</dt><dd className="mono">{e.locks.acquisitions.toLocaleString()}</dd></div>
                    <div><dt>Had to wait</dt><dd className="mono">{e.locks.contended} ({contention}%)</dd></div>
                    <div><dt>Deepest queue</dt><dd className="mono">{e.locks.peakQueueDepth}</dd></div>
                    <div><dt>Locks held now</dt><dd className="mono">{e.locks.activeKeys}</dd></div>
                  </dl>
                </div>
                <div className="engine-block">
                  <span className="eyebrow">Outcomes</span>
                  <dl>
                    <div><dt>Accepted</dt><dd className="mono">{e.bids.accepted}</dd></div>
                    <div><dt>Rejected by rules</dt><dd className="mono">{e.bids.rejected}</dd></div>
                    <div><dt>Version conflicts</dt><dd className="mono">{e.bids.conflicts}</dd></div>
                    <div><dt>Anti-snipe extensions</dt><dd className="mono">{e.bids.extensions}</dd></div>
                  </dl>
                </div>
              </div>
            ) : (
              <div className="skeleton" style={{ height: 180 }} />
            )}
          </section>
          <section className="panel panel-pad">
            {overview ? <VolumeChart data={overview.bidsPerFiveMinutes} now={now} /> : <div className="skeleton" style={{ height: 220 }} />}
            {overview?.busiestLot && (
              <p className="subtle busiest">
                Busiest live lot:{' '}
                <Link to={`/lots/${overview.busiestLot.id}`} className="link">
                  {overview.busiestLot.title}
                </Link>{' '}
                · {overview.busiestLot.bidCount} bids
              </p>
            )}
          </section>
        </div>

        <section className="panel panel-pad lab">
          <div className="row between wrap gap-16">
            <div>
              <h2 className="admin-title">
                <FlaskConical size={18} /> Concurrency Lab
              </h2>
              <p className="muted lab-intro">
                Fire a burst of simultaneous bids at one lot through the real bid engine, three times: with no protection, with only the database version check,
                and with the full BidWave engine. The same bids are used every time.
              </p>
            </div>
            <div className="lab-form">
              <label className="field">
                <span>Bidders</span>
                <input className="input mono" type="number" min={2} max={200} value={labForm.bidders} onChange={(ev) => setLabForm({ ...labForm, bidders: Number(ev.target.value) })} />
              </label>
              <label className="field">
                <span>Bids each</span>
                <input className="input mono" type="number" min={1} max={20} value={labForm.bidsPerBidder} onChange={(ev) => setLabForm({ ...labForm, bidsPerBidder: Number(ev.target.value) })} />
              </label>
              <label className="field">
                <span>Simulated DB latency (ms)</span>
                <input className="input mono" type="number" min={0} max={50} value={labForm.latencyMs} onChange={(ev) => setLabForm({ ...labForm, latencyMs: Number(ev.target.value) })} />
              </label>
              <button type="button" className="btn btn-mint" onClick={runLab} disabled={labBusy}>
                {labBusy ? <span className="spinner" /> : <Zap size={16} />} Run {labForm.bidders * labForm.bidsPerBidder} bids
              </button>
            </div>
          </div>
          <AnimatePresence>
            {lab && (
              <motion.div className="lab-results" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {lab.map((r, i) => (
                  <LabCard key={r.mode} r={r} index={i} />
                ))}
                <p className="subtle lab-note">
                  Every burst targets a single lot, the worst case. The BidWave engine&apos;s longer run time is the honest cost of fairness: bids on the same lot queue
                  behind its lock, while bids on different lots never wait for each other. Most bids are rejected only because a higher bid in the same burst got there first.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </section>

        <div className="admin-grid">
          <section className="panel panel-pad">
            <div className="row between wrap gap-12">
              <h2 className="admin-title">
                <ShieldCheck size={18} /> Fraud flags
              </h2>
              <div className="row gap-8">
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => setShowAll((s) => !s)} aria-pressed={showAll}>
                  {showAll ? 'Open only' : 'Show resolved'}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => api('/admin/analyze', { method: 'POST' }), 'Fraud analysis complete')}>
                  Run analysis
                </button>
              </div>
            </div>
            {flags.length ? (
              <ul className="flags">
                <AnimatePresence initial={false}>
                  {flags.map((f) => (
                    <motion.li key={f.id} layout initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }} className={`flag ${f.resolved ? 'is-resolved' : ''}`}>
                      <div className="flag-head">
                        <span className={`pill flag-kind kind-${f.kind.toLowerCase()}`}>
                          <Lock size={11} /> {FLAG_LABEL[f.kind]}
                        </span>
                        <span className="subtle">{timeAgo(f.ts, now)}</span>
                      </div>
                      <strong>
                        {f.user.name} <span className="subtle mono">@{f.user.username} · trust {f.user.trustScore}</span>
                      </strong>
                      <p className="muted">{f.detail}</p>
                      <div className="row between gap-8">
                        {f.lot ? (
                          <Link to={`/lots/${f.lot.id}`} className="link subtle">
                            {f.lot.title}
                          </Link>
                        ) : (
                          <span />
                        )}
                        {!f.resolved && (
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(() => api(`/admin/flags/${f.id}/resolve`, { method: 'POST' }), 'Flag resolved')}>
                            Mark reviewed
                          </button>
                        )}
                      </div>
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            ) : (
              <p className="subtle">No open flags. The floor looks clean.</p>
            )}
          </section>
          <section className="panel panel-pad">
            <h2 className="admin-title">Audit log</h2>
            <div className="table-wrap audit" tabIndex={0} role="region" aria-label="Audit log entries">
              <table className="table">
                <tbody>
                  {audit.map((a) => (
                    <tr key={a.id}>
                      <td className="subtle mono">{clockTime(a.ts)}</td>
                      <td>
                        <span className="pill">{a.action.replace(/_/g, ' ').toLowerCase()}</span>
                      </td>
                      <td>
                        <strong>{a.name ?? 'System'}</strong> <span className="muted">{a.detail}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <section className="panel panel-pad">
          <h2 className="admin-title">
            <Users size={18} /> People
          </h2>
          <p className="muted lab-intro">Everyone who signed up, newest first. Display names appear on the projector, so you can replace one with a neutral name on every screen.</p>
          {people.length ? (
            <div className="table-wrap audit" tabIndex={0} role="region" aria-label="People who signed up">
              <table className="table">
                <tbody>
                  {people.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <strong>{p.name}</strong> <span className="subtle mono">@{p.username}</span>
                      </td>
                      <td className="subtle">{p.role.toLowerCase()}</td>
                      <td>
                        {p.name !== `Guest ${p.id}` && (
                          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Hide the name ${p.name}`} onClick={() => act(() => api(`/admin/people/${p.id}/hide-name`, { method: 'POST' }), 'Name hidden on every screen')}>
                            Hide name
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="subtle">Nobody has signed up yet.</p>
          )}
        </section>
      </div>
    </Page>
  );
}
