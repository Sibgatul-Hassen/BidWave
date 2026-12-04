import { Plus, Projector, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { CauseProgress, Countdown, StatusPill, StrategyBadge } from '../components/Live.tsx';
import { CATEGORIES, LotActions } from '../components/LotActions.tsx';
import { Page } from '../components/Page.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { useToast } from '../components/Toasts.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import { formatMoney, parseMoney } from '../lib/format.ts';
import { lotFromMessage, useLive, useRefetch } from '../lib/realtime.ts';
import type { AuctionEvent, Lot, StrategyType } from '../lib/types.ts';

interface StudioEvent {
  event: AuctionEvent;
  lots: Lot[];
}

function NewEventForm({ onCreated, onCancel }: { onCreated: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ title: '', cause: '', description: '', goal: '1500' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const goalCents = parseMoney(form.goal);
    if (!goalCents) return setError('Enter a fundraising goal, for example 1500.');
    setBusy(true);
    setError(null);
    try {
      await api('/events', { method: 'POST', body: { title: form.title, cause: form.cause, description: form.description, goalCents } });
      toast({ tone: 'success', title: 'Event created', body: 'Now add some lots to it.' });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the event.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <motion.form className="panel panel-pad studio-form" onSubmit={submit} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
      <div className="row between">
        <h2 className="display display-m">New event</h2>
        <button type="button" className="icon-btn" onClick={onCancel} aria-label="Cancel new event">
          <X size={16} />
        </button>
      </div>
      <div className="form-grid">
        <label className="field">
          <span>Event title</span>
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Spring Gala" required />
        </label>
        <label className="field">
          <span>Fundraising goal</span>
          <input className="input mono" inputMode="decimal" value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} required />
        </label>
        <label className="field span-2">
          <span>The cause</span>
          <input className="input" value={form.cause} onChange={(e) => setForm({ ...form, cause: e.target.value })} placeholder="New instruments for the school band" required />
        </label>
        <label className="field span-2">
          <span>Description (optional)</span>
          <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </label>
      </div>
      {error && <p className="form-error">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        {busy ? <span className="spinner" /> : <Plus size={16} />} Create event
      </button>
    </motion.form>
  );
}

function NewLotForm({ eventId, onCreated, onCancel }: { eventId: number; onCreated: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [strategy, setStrategy] = useState<StrategyType>('ENGLISH');
  const [f, setF] = useState({ title: '', description: '', category: 'Art', starting: '50', increment: '5', duration: '15', startsIn: '0', floor: '20', drop: '5', interval: '15' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const startingCents = parseMoney(f.starting);
    const minIncrementCents = parseMoney(f.increment);
    if (!startingCents || !minIncrementCents) return setError('Enter a starting price and a minimum increment.');
    const body: Record<string, unknown> = {
      title: f.title,
      description: f.description,
      category: f.category,
      strategy,
      startingCents,
      minIncrementCents,
      durationMinutes: Number(f.duration),
      startsInMinutes: Number(f.startsIn) || 0,
    };
    if (strategy === 'DUTCH') {
      body.floorCents = parseMoney(f.floor);
      body.dropCents = parseMoney(f.drop);
      body.dropIntervalSeconds = Math.round(Number(f.interval));
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/events/${eventId}/lots`, { method: 'POST', body });
      toast({ tone: 'success', title: 'Lot listed', body: `${f.title} is on the floor.` });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not list the lot.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.form className="studio-form lot-form" onSubmit={submit} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
      <div className="row between wrap gap-12">
        <h3>List a new lot</h3>
        <Segmented
          kind="radio"
          label="Auction format"
          thumbId={`fmt-${eventId}`}
          value={strategy}
          onChange={setStrategy}
          options={[
            { value: 'ENGLISH', label: 'English' },
            { value: 'DUTCH', label: 'Dutch' },
            { value: 'SEALED', label: 'Sealed' },
          ]}
        />
      </div>
      <div className="form-grid">
        <label className="field">
          <span>Title</span>
          <input className="input" value={f.title} onChange={set('title')} required />
        </label>
        <label className="field">
          <span>Category</span>
          <select className="select" value={f.category} onChange={set('category')}>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label className="field span-2">
          <span>Description</span>
          <textarea className="textarea" value={f.description} onChange={set('description')} required minLength={10} />
        </label>
        <label className="field">
          <span>{strategy === 'DUTCH' ? 'Opening (highest) price' : 'Starting price'}</span>
          <input className="input mono" inputMode="decimal" value={f.starting} onChange={set('starting')} />
        </label>
        <label className="field">
          <span>Minimum increment</span>
          <input className="input mono" inputMode="decimal" value={f.increment} onChange={set('increment')} />
        </label>
        <label className="field">
          <span>Duration (minutes)</span>
          <input className="input mono" type="number" min={1} value={f.duration} onChange={set('duration')} />
        </label>
        <label className="field">
          <span>Opens in (minutes, 0 = now)</span>
          <input className="input mono" type="number" min={0} value={f.startsIn} onChange={set('startsIn')} />
        </label>
        {strategy === 'DUTCH' && (
          <>
            <label className="field">
              <span>Floor price</span>
              <input className="input mono" inputMode="decimal" value={f.floor} onChange={set('floor')} />
            </label>
            <label className="field">
              <span>Price drop per step</span>
              <input className="input mono" inputMode="decimal" value={f.drop} onChange={set('drop')} />
            </label>
            <label className="field">
              <span>Seconds between drops</span>
              <input className="input mono" type="number" min={2} value={f.interval} onChange={set('interval')} />
            </label>
          </>
        )}
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="row gap-8">
        <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? <span className="spinner" /> : <Plus size={15} />} List lot
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </motion.form>
  );
}

export default function Seller() {
  const { user, ready } = useAuth();
  const [events, setEvents] = useState<StudioEvent[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [addingTo, setAddingTo] = useState<number | null>(null);

  const load = useCallback(() => {
    api<{ events: StudioEvent[] }>('/seller/overview')
      .then((r) => setEvents(r.events))
      .catch(() => setEvents([]));
  }, []);
  useEffect(() => {
    if (user && user.role !== 'BIDDER') load();
  }, [user, load]);

  useRefetch(load);
  useLive(events?.map((e) => `event:${e.event.id}`) ?? [], (m) => {
    if (m.type === 'EVENT_PROGRESS') {
      setEvents((list) => list?.map((s) => (s.event.id === m.data.event.id ? { ...s, event: m.data.event } : s)) ?? list);
      return;
    }
    const lot = lotFromMessage(m);
    if (!lot) return;
    setEvents((list) =>
      list?.map((s) => {
        if (s.event.id !== lot.eventId) return s;
        const exists = s.lots.some((l) => l.id === lot.id);
        return { ...s, lots: exists ? s.lots.map((l) => (l.id === lot.id ? lot : l)) : [lot, ...s.lots] };
      }) ?? list,
    );
  });

  if (ready && !user) return <Navigate to="/login?next=/seller" replace />;
  if (user?.role === 'BIDDER') {
    return (
      <Page title="Seller studio">
        <div className="container">
          <div className="empty">
            <strong>Seller studio is for seller accounts.</strong>
            <span>Create a separate seller account to run a fundraiser. That keeps bidding and selling cleanly apart.</span>
          </div>
        </div>
      </Page>
    );
  }

  return (
    <Page title="Seller studio">
      <div className="container">
        <header className="page-head row between wrap gap-16">
          <div>
            <span className="eyebrow">Seller studio</span>
            <h1 className="display display-l">
              Your <em>events</em>
            </h1>
            <p className="lead">Create a fundraiser, list your lots and watch the bids roll in live.</p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => setCreating((c) => !c)} aria-expanded={creating}>
            <Plus size={17} /> New event
          </button>
        </header>

        <AnimatePresence>{creating && <NewEventForm onCancel={() => setCreating(false)} onCreated={() => (setCreating(false), load())} />}</AnimatePresence>

        {events?.length === 0 && !creating && (
          <div className="empty">
            <strong>No events yet.</strong>
            <span>Create your first fundraiser to start listing lots.</span>
          </div>
        )}

        <div className="stack gap-24 studio-events">
          {events?.map(({ event, lots }, i) => (
            <motion.section key={event.id} className={`panel panel-pad studio-event accent-${event.accent}`} initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
              <div className="studio-event-head">
                <div>
                  <span className="eyebrow">{event.title}</span>
                  <h2 className="display display-m">{event.cause}</h2>
                </div>
                <div className="studio-event-side">
                  <CauseProgress event={event} />
                  <div className="row gap-8 wrap">
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAddingTo(addingTo === event.id ? null : event.id)}>
                      <Plus size={15} /> Add lot
                    </button>
                    <Link to={`/audience/${event.id}`} className="btn btn-quiet btn-sm">
                      <Projector size={15} /> Project
                    </Link>
                  </div>
                </div>
              </div>
              <AnimatePresence>
                {addingTo === event.id && <NewLotForm eventId={event.id} onCancel={() => setAddingTo(null)} onCreated={() => (setAddingTo(null), load())} />}
              </AnimatePresence>
              {lots.length ? (
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Lot</th>
                        <th>Format</th>
                        <th>Status</th>
                        <th>Price</th>
                        <th>Bids</th>
                        <th>Time</th>
                        <th>Leader / winner</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {lots.map((l) => (
                        <tr key={l.id}>
                          <td>
                            <Link to={`/lots/${l.id}`} className="link">
                              {l.title}
                            </Link>
                          </td>
                          <td>
                            <StrategyBadge strategy={l.strategy} label={l.strategyLabel} />
                          </td>
                          <td>
                            <StatusPill lot={l} />
                          </td>
                          <td className="mono">{l.status === 'CLOSED' ? formatMoney(l.finalCents) : l.strategy === 'SEALED' ? 'sealed' : formatMoney(l.currentCents)}</td>
                          <td className="mono">{l.bidCount}</td>
                          <td>
                            <Countdown lot={l} showLabel={false} />
                          </td>
                          <td>{l.status === 'CLOSED' ? (l.winnerName ?? '—') : (l.leaderName ?? (l.strategy === 'SEALED' ? 'hidden' : '—'))}</td>
                          <td>
                            <LotActions lot={l} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="subtle">No lots yet. Add the first one.</p>
              )}
            </motion.section>
          ))}
        </div>
      </div>
    </Page>
  );
}
