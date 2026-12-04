import { ArrowRight, Gavel, Store } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { LogoMark } from '../components/Logo.tsx';
import { Page } from '../components/Page.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { useToast } from '../components/Toasts.tsx';
import { api, ApiError } from '../lib/api.ts';
import { useAuth } from '../lib/auth.tsx';
import type { User } from '../lib/types.ts';

const homeFor = (user: User) => (user.role === 'ADMIN' ? '/admin' : user.role === 'SELLER' ? '/seller' : '/auctions');

/** Only allow same-site relative redirects after sign-in. */
function safeNext(next: string | null): string | null {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : null;
}

function AuthShell({ title, subtitle, children }: { title: ReactNode; subtitle: string; children: ReactNode }) {
  return (
    <Page className="auth-page" title="Sign in">
      <div className="container auth-shell">
        <motion.aside className="auth-visual panel" initial={{ opacity: 0, x: -24 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.6 }}>
          <motion.div className="auth-mark" animate={{ y: [0, -12, 0], rotate: [0, -4, 0] }} transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}>
            <LogoMark size={148} className="" />
          </motion.div>
          <h2 className="display display-m">
            Raise your <em>paddle</em>.
          </h2>
          <p className="muted">Bid from your phone, watch the room react, and know that every bid you place is counted exactly once.</p>
          <div className="auth-rings" aria-hidden>
            <span />
            <span />
            <span />
          </div>
        </motion.aside>
        <motion.section className="auth-card panel panel-pad" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.08 }}>
          <h1 className="display display-m">{title}</h1>
          <p className="muted auth-sub">{subtitle}</p>
          {children}
        </motion.section>
      </div>
    </Page>
  );
}

const DEMOS = [
  { username: 'ava', label: 'Ava', role: 'Bidder' },
  { username: 'atelier', label: 'Atelier', role: 'Seller' },
  { username: 'admin', label: 'Admin', role: 'Admin' },
];

export function Login() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [search] = useSearchParams();
  const next = safeNext(search.get('next'));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoAdmin, setDemoAdmin] = useState(false);

  useEffect(() => {
    if (user) navigate(next ?? homeFor(user), { replace: true });
  }, [user, next, navigate]);
  useEffect(() => {
    // The demo admin only works on the computer running BidWave, so phones are not offered it.
    api<{ demoAdmin: boolean }>('/meta')
      .then((m) => setDemoAdmin(m.demoAdmin))
      .catch(() => {});
  }, []);

  const doLogin = async (u: string, p: string) => {
    setBusy(true);
    setError(null);
    try {
      const me = await login(u, p);
      toast({ tone: 'success', title: `Welcome back, ${me.displayName}` });
      navigate(next ?? homeFor(me), { replace: true });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void doLogin(username, password);
  };

  return (
    <AuthShell title={<>Welcome <em>back</em></>} subtitle="Sign in to bid, run your seller studio or open the admin console.">
      <form className="stack gap-16" onSubmit={onSubmit}>
        <label className="field">
          <span>Username</span>
          <input className="input" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <span className="spinner" /> : <ArrowRight size={18} />} Sign in
        </button>
      </form>
      <div className="auth-demo">
        <span className="eyebrow">Or try a demo account</span>
        <div className="chips">
          {DEMOS.filter((d) => demoAdmin || d.role !== 'Admin').map((d) => (
            <button key={d.username} type="button" className="chip" disabled={busy} onClick={() => void doLogin(d.username, 'bidwave-demo')}>
              {d.label} <span className="subtle">· {d.role}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="auth-switch muted">
        New to BidWave?{' '}
        <Link to={`/register${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="link">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}

export function Register() {
  const { register, user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [search] = useSearchParams();
  const next = safeNext(search.get('next'));
  const [role, setRole] = useState<'BIDDER' | 'SELLER'>(search.get('role') === 'seller' ? 'SELLER' : 'BIDDER');
  const [form, setForm] = useState({ username: '', displayName: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user && !busy) navigate(next ?? homeFor(user), { replace: true });
  }, [user, busy, next, navigate]);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await register({ ...form, role });
      toast({ tone: 'success', title: `Welcome to BidWave, ${me.displayName}`, body: role === 'SELLER' ? 'Your seller studio is ready.' : 'Find a lot and raise your paddle.' });
      navigate(next ?? homeFor(me), { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create your account. Please try again.');
      setBusy(false);
    }
  };

  const set = (key: keyof typeof form) => (e: ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <AuthShell title={<>Join the <em>floor</em></>} subtitle="All we need is a username, a display name and a password. No email, no phone number.">
      <form className="stack gap-16" onSubmit={onSubmit}>
        <Segmented
          kind="radio"
          label="Account type"
          className="role-toggle"
          thumbId="role-thumb"
          value={role}
          onChange={setRole}
          options={[
            { value: 'BIDDER', label: <span className="row gap-8"><Gavel size={16} /> I want to bid</span> },
            { value: 'SELLER', label: <span className="row gap-8"><Store size={16} /> I want to sell</span> },
          ]}
        />
        <label className="field">
          <span>Username</span>
          <input className="input" autoComplete="username" value={form.username} onChange={set('username')} required minLength={3} maxLength={24} />
          <small>3–24 characters: letters, numbers, dot, dash or underscore.</small>
        </label>
        <label className="field">
          <span>Display name</span>
          <input className="input" autoComplete="nickname" value={form.displayName} onChange={set('displayName')} required minLength={2} maxLength={40} />
          <small>This is what the room sees on the leaderboard.</small>
        </label>
        <label className="field">
          <span>Password</span>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} required minLength={8} />
          <small>At least 8 characters.</small>
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={busy}>
          {busy ? <span className="spinner" /> : <ArrowRight size={18} />} Create {role === 'SELLER' ? 'seller' : 'bidder'} account
        </button>
      </form>
      <p className="auth-switch muted">
        Already have an account?{' '}
        <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`} className="link">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
