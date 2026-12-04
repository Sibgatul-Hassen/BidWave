import { LogOut, Menu, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useAuth } from '../lib/auth.tsx';
import { useConnectionStatus } from '../lib/realtime.ts';
import { LogoMark, Wordmark } from './Logo.tsx';

const STATUS_LABEL = { idle: 'Offline', connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting' } as const;

export function Header() {
  const { user, logout } = useAuth();
  const status = useConnectionStatus();
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  useEffect(() => setMenuOpen(false), [location.pathname]);

  const links = [
    { to: '/auctions', label: 'Live auctions' },
    { to: '/audience', label: 'Audience' },
    ...(user && user.role !== 'BIDDER' ? [{ to: '/seller', label: 'Seller studio' }] : []),
    ...(user?.role === 'ADMIN' ? [{ to: '/admin', label: 'Admin' }] : []),
  ];
  const accountPath = user?.role === 'ADMIN' ? '/admin' : user?.role === 'SELLER' ? '/seller' : '/account';

  return (
    <header className={`site-header${scrolled || menuOpen ? ' is-scrolled' : ''}`}>
      <div className="container">
        <Link to="/" className="brand" aria-label="BidWave home">
          <LogoMark />
          <Wordmark />
        </Link>

        <nav className="nav" aria-label="Main">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? 'active' : undefined)}>
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="nav-pill" className="nav-indicator" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                  {l.label}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="header-actions">
          <span className="conn" data-status={status} title={`Real-time connection: ${STATUS_LABEL[status]}`}>
            <span className="dot" />
            <span className="conn-label">{STATUS_LABEL[status]}</span>
          </span>
          {user ? (
            <>
              <Link to={accountPath} className="user-chip hide-mobile" title="Your account">
                <span className="avatar" data-initial={user.displayName.slice(0, 1).toUpperCase()} aria-hidden />
                <span className="sr-only">Your account: </span>
                {user.displayName}
              </Link>
              <button type="button" className="icon-btn hide-mobile" onClick={logout} aria-label="Sign out" title="Sign out">
                <LogOut size={17} />
              </button>
            </>
          ) : (
            <>
              <Link to="/login" className="btn btn-quiet btn-sm hide-mobile">
                Sign in
              </Link>
              <Link to="/register" className="btn btn-primary btn-sm hide-mobile">
                Start bidding
              </Link>
            </>
          )}
          <button
            type="button"
            className="icon-btn menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="mobile-nav"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>

      <AnimatePresence>
        {menuOpen && (
          <motion.nav
            id="mobile-nav"
            className="mobile-nav"
            aria-label="Mobile"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.22 }}
          >
            {links.map((l) => (
              <NavLink key={l.to} to={l.to}>
                {l.label}
              </NavLink>
            ))}
            {user ? (
              <>
                <NavLink to={accountPath}>Your account ({user.displayName})</NavLink>
                <button type="button" onClick={logout}>
                  Sign out
                </button>
              </>
            ) : (
              <>
                <NavLink to="/login">Sign in</NavLink>
                <NavLink to="/register">Create an account</NavLink>
              </>
            )}
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
