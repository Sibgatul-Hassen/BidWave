import { CircleQuestionMark, Gavel, Projector, ShieldCheck, Store } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ComponentType } from 'react';
import { useUI, type HelpTab } from '../lib/ui.tsx';
import { Modal } from './Modal.tsx';
import { Segmented } from './Segmented.tsx';

interface Guide {
  id: HelpTab;
  label: string;
  icon: ComponentType<{ size?: number }>;
  intro: string;
  steps: { title: string; body: string }[];
  tips: string[];
}

const GUIDES: Guide[] = [
  {
    id: 'audience',
    label: 'Audience',
    icon: Projector,
    intro: 'Watching, presenting or just curious? You need no account to follow along.',
    steps: [
      { title: 'Open the audience screen', body: 'Choose "Audience" in the top bar. It is built for a projector: a huge live price, the countdown, the leading bidder and a ticker of the latest bids.' },
      { title: 'Pick what to show', body: 'Use the event switcher to choose a fundraiser. The screen follows the lot with the most recent action, or you can pin one lot from its page.' },
      { title: 'Let the room join', body: 'The QR code on screen opens the featured lot on any phone. Anyone who scans it can sign in and bid within seconds.' },
      { title: 'Go full screen', body: 'Press the full-screen button (or F11) and leave it running. The screen reconnects by itself if the network drops.' },
    ],
    tips: ['Every glowing light in the 3D sea is a live lot. Each real bid sends a ripple across it.', 'Countdowns are synced to the server, so the projector and every phone agree to the second.'],
  },
  {
    id: 'bidder',
    label: 'Bidder',
    icon: Gavel,
    intro: 'Find a lot you love, place your bid, and watch the room react in real time.',
    steps: [
      { title: 'Create a bidder account', body: 'Choose "Sign in", then "Create an account", and pick Bidder. You only need a username, a display name and a password.' },
      { title: 'Browse live auctions', body: 'The Live auctions page lists every open lot with its format, current price and time left. Filter by format or search by name.' },
      { title: 'Place a bid', body: 'Open a lot, tap a quick-bid chip or type your own amount, and press "Place bid" (or Enter). You see instantly whether you lead, and so does everyone else.' },
      { title: 'Track your bids', body: 'Your dashboard groups the lots you lead, the ones where you have been outbid, your sealed bids, your wins and your watchlist.' },
    ],
    tips: [
      'English: the highest bid when time runs out wins. A bid in the final 10 seconds adds 30 seconds, so nobody can snipe.',
      'Dutch: the price falls on a clock. The first person to accept the price wins on the spot.',
      'Sealed: nobody sees anyone else\'s bid. The highest bidder wins but pays the second-highest bid, so just bid what it is worth to you.',
    ],
  },
  {
    id: 'seller',
    label: 'Seller',
    icon: Store,
    intro: 'Run a fundraiser: create an event for your cause and list the lots people will compete for.',
    steps: [
      { title: 'Create a seller account', body: 'Register and pick Seller. Seller accounts cannot bid, which keeps your own lots clean.' },
      { title: 'Create an event', body: 'In Seller studio, choose "New event". Give it a title, the cause it supports and a fundraising goal. Its progress bar fills as lots sell.' },
      { title: 'List lots', body: 'Add lots to your event: title, description, category, auction format, starting price, minimum increment and duration. Lots can open now or on a delay.' },
      { title: 'Watch it live', body: 'Your studio updates in real time as bids arrive and lots close, showing who won and for how much. You can edit or withdraw a lot until its first bid.' },
    ],
    tips: ['Dutch lots also need a floor price, a price drop and a drop interval.', 'Put the audience screen on a projector during your event. It is the best way to build momentum in the room.'],
  },
  {
    id: 'admin',
    label: 'Admin',
    icon: ShieldCheck,
    intro: 'Keep the auction house healthy, fair and ready for the show.',
    steps: [
      { title: 'Open the admin console', body: 'Sign in with an admin account and choose "Admin". You see live totals, the bid engine\'s worker pool and lock statistics, and bid volume over the last hour.' },
      { title: 'Review fraud flags', body: 'BidWave flags bidding bursts, sellers bidding on their own lots, and shill patterns: accounts that only push up one seller\'s prices, or pairs that keep outbidding each other. Review each flag and resolve it.' },
      { title: 'Run the Concurrency Lab', body: 'Fire a burst of simultaneous bids through the real engine three ways: unprotected, with a version check only, and with the full BidWave engine. It shows exactly how many bids an unsafe engine would lose.' },
      { title: 'Start a showcase lot', body: 'One click creates a short, fresh English auction on the live floor, perfect for a room demo. The audience screen switches to it by itself.' },
      { title: 'Keep the projector friendly', body: 'Under People, replace a rude display name with a neutral one on every screen. You can also withdraw any lot from its page.' },
    ],
    tips: ['The audit log records sign-ins, new events and lots, closures, flags and lab runs.', 'Demo bots are clearly labelled "· bot" and never bid in a lot\'s final 25 seconds.'],
  },
];

const DEMO_ACCOUNTS: [string, string][] = [
  ['ava · noah · mira · leo', 'Bidders'],
  ['atelier · civic', 'Sellers'],
  ['admin', 'Admin'],
];

export function HelpModal() {
  const { helpOpen, helpTab, setHelpTab, closeAll } = useUI();
  const guide = GUIDES.find((g) => g.id === helpTab) ?? GUIDES[1]!;

  return (
    <Modal open={helpOpen} onClose={closeAll} title="User manual" icon={<CircleQuestionMark size={22} className="help-title-icon" />} width={820}>
      <div className="help">
        <Segmented
          kind="tab"
          label="Choose your role"
          className="help-tabs"
          thumbId="help-thumb"
          idPrefix="help-tab"
          controls="help-panel"
          value={helpTab}
          onChange={setHelpTab}
          options={GUIDES.map((g) => ({
            value: g.id,
            label: (
              <span className="row gap-8">
                <g.icon size={16} />
                {g.label}
              </span>
            ),
          }))}
        />

        <AnimatePresence mode="wait">
          <motion.div
            key={guide.id}
            id="help-panel"
            role="tabpanel"
            aria-labelledby={`help-tab-${guide.id}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.28 }}
          >
            <p className="lead help-intro">{guide.intro}</p>
            <ol className="help-steps">
              {guide.steps.map((step, i) => (
                <motion.li
                  key={step.title}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.06 * i, duration: 0.35 }}
                >
                  <span className="help-num mono">{String(i + 1).padStart(2, '0')}</span>
                  <div>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                  </div>
                </motion.li>
              ))}
            </ol>
            <div className="help-tips">
              <span className="eyebrow">Good to know</span>
              <ul>
                {guide.tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            </div>
          </motion.div>
        </AnimatePresence>

        <div className="help-demo">
          <span className="eyebrow">Try it with demo accounts</span>
          <div className="help-demo-grid">
            {DEMO_ACCOUNTS.map(([names, role]) => (
              <div key={role}>
                <strong>{role}</strong>
                <span className="mono">{names}</span>
              </div>
            ))}
          </div>
          <p className="subtle">
            Every demo account uses the password <kbd>bidwave-demo</kbd>. They are fictional and exist only for trying the system. The admin account only works on the computer running BidWave.
          </p>
        </div>
      </div>
    </Modal>
  );
}
