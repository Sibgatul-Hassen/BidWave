import { Pencil, Undo2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import type { Lot } from '../lib/types.ts';
import { Modal } from './Modal.tsx';
import { useToast } from './Toasts.tsx';

export const CATEGORIES = ['Art', 'Craft', 'Experience', 'Tech', 'Food', 'Travel', 'Music', 'Sport', 'Books', 'Collectible'];

/**
 * Edit and withdraw buttons for a lot's seller (until the first bid) and for
 * admins (who can withdraw a lot at any time). Renders nothing for anyone else.
 */
export function LotActions({ lot }: { lot: Lot }) {
  const { user } = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', category: '' });
  const [error, setError] = useState<string | null>(null);

  const admin = user?.role === 'ADMIN';
  if (!user || (lot.sellerId !== user.id && !admin) || lot.status === 'CLOSED') return null;
  const untouched = lot.bidCount === 0;
  if (!untouched && !admin) return null;

  const fail = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Please try again.');

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/lots/${lot.id}`, { method: 'PUT', body: form });
      setEditing(false);
      toast({ tone: 'success', title: 'Lot updated' });
    } catch (err) {
      setError(fail(err));
    }
  };

  const withdraw = async () => {
    if (!confirming) {
      setConfirming(true);
      window.setTimeout(() => setConfirming(false), 4000);
      return;
    }
    try {
      await api(`/lots/${lot.id}/withdraw`, { method: 'POST' });
      toast({ tone: 'success', title: 'Lot withdrawn', body: lot.title });
    } catch (err) {
      toast({ tone: 'error', title: 'Could not withdraw the lot', body: fail(err) });
    }
  };

  return (
    <span className="lot-actions">
      {untouched && (
        <button
          type="button"
          className="btn btn-quiet btn-sm"
          aria-label={`Edit ${lot.title}`}
          onClick={() => {
            setForm({ title: lot.title, description: lot.description, category: lot.category });
            setError(null);
            setEditing(true);
          }}
        >
          <Pencil size={14} /> Edit
        </button>
      )}
      <button type="button" className={`btn btn-sm ${confirming ? 'btn-danger' : 'btn-quiet'}`} aria-label={`${confirming ? 'Confirm: withdraw' : 'Withdraw'} ${lot.title}`} onClick={withdraw}>
        <Undo2 size={14} /> {confirming ? 'Confirm: withdraw' : 'Withdraw'}
      </button>
      <Modal open={editing} onClose={() => setEditing(false)} title="Edit lot" width={560}>
        <form className="stack gap-16" onSubmit={save}>
          <label className="field">
            <span>Title</span>
            <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required minLength={3} maxLength={80} />
          </label>
          <label className="field">
            <span>Category</span>
            <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Description</span>
            <textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required minLength={10} maxLength={600} />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="btn btn-primary">
            Save changes
          </button>
        </form>
      </Modal>
    </span>
  );
}
