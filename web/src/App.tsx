import { AnimatePresence, MotionConfig } from 'motion/react';
import { useEffect, useRef } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { AboutModal } from './components/AboutModal.tsx';
import { Footer } from './components/Footer.tsx';
import { Header } from './components/Header.tsx';
import { HelpModal } from './components/HelpModal.tsx';
import { useToast } from './components/Toasts.tsx';
import { api } from './lib/api.ts';
import { useAuth } from './lib/auth.tsx';
import { formatMoney, setCurrency } from './lib/format.ts';
import { useLive } from './lib/realtime.ts';
import type { Lot } from './lib/types.ts';
import Account from './pages/Account.tsx';
import Admin from './pages/Admin.tsx';
import Auctions from './pages/Auctions.tsx';
import Audience from './pages/Audience.tsx';
import { Login, Register } from './pages/Auth.tsx';
import EventPage from './pages/EventPage.tsx';
import Home from './pages/Home.tsx';
import LotPage from './pages/LotPage.tsx';
import NotFound from './pages/NotFound.tsx';
import Seller from './pages/Seller.tsx';

/** App-wide: tell a bidder the moment someone takes the lead from them, wherever they are in the app. */
function useOutbidAlerts() {
  const { user } = useAuth();
  const toast = useToast();
  const leaders = useRef(new Map<number, number | null>());

  useEffect(() => {
    leaders.current.clear();
    if (user?.role !== 'BIDDER') return;
    api<{ leading: Lot[] }>('/me/overview')
      .then((r) => r.leading.forEach((l) => leaders.current.set(l.id, user.id)))
      .catch(() => {});
  }, [user]);

  useLive(['global'], (message) => {
    if (message.type !== 'BID_ACCEPTED' || !user) return;
    const lot = message.data.lot;
    const previous = leaders.current.get(lot.id);
    if (previous === user.id && lot.leaderId !== user.id) {
      toast({ tone: 'flare', title: 'You have been outbid', body: `${lot.title} is now ${formatMoney(lot.currentCents)}.` });
    }
    leaders.current.set(lot.id, lot.leaderId);
  });
}

export default function App() {
  const location = useLocation();
  const immersive = location.pathname.startsWith('/audience');
  useOutbidAlerts();

  useEffect(() => {
    api<{ currency: string }>('/meta')
      .then((m) => setCurrency(m.currency))
      .catch(() => {});
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {!immersive && <Header />}
      <AnimatePresence mode="wait" initial={false}>
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<Home />} />
          <Route path="/auctions" element={<Auctions />} />
          <Route path="/events/:id" element={<EventPage />} />
          <Route path="/lots/:id" element={<LotPage />} />
          <Route path="/audience" element={<Audience />} />
          <Route path="/audience/:eventId" element={<Audience />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/account" element={<Account />} />
          <Route path="/seller" element={<Seller />} />
          <Route path="/admin" element={<Admin />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </AnimatePresence>
      <Footer />
      <AboutModal />
      <HelpModal />
    </MotionConfig>
  );
}
