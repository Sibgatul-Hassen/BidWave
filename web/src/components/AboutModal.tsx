import { Eye, HandHeart, Radio, ShieldCheck } from 'lucide-react';
import { motion } from 'motion/react';
import { useUI } from '../lib/ui.tsx';
import { LogoMark } from './Logo.tsx';
import { Modal } from './Modal.tsx';

const PILLARS = [
  {
    icon: ShieldCheck,
    title: 'Fair by construction',
    body: 'Every lot has its own lock, and every write is double-checked against a version number. Two people pressing "Bid" in the same millisecond can never erase each other.',
  },
  {
    icon: Radio,
    title: 'Live for the whole room',
    body: 'Bids travel over WebSockets to every phone and to the projector at once. Countdowns are synced to the server clock, so every screen shows the same truth.',
  },
  {
    icon: Eye,
    title: 'Transparent where it matters',
    body: 'Fundraising progress is public. Sealed bids stay secret until the hammer falls. Suspicious patterns, such as shill bidding, are flagged for organisers to review.',
  },
];

export function AboutModal() {
  const { aboutOpen, closeAll, openHelp } = useUI();
  return (
    <Modal open={aboutOpen} onClose={closeAll} title="About BidWave" icon={<LogoMark size={30} className="" />}>
      <div className="about">
        <p className="lead about-lead">
          BidWave is a live auction house for community fundraisers, clubs and charity nights. A whole room bids from their
          phones while one shared screen shows every bid land within milliseconds.
        </p>

        <motion.div
          className="about-goal"
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.15, duration: 0.5 }}
        >
          <span className="eyebrow">Our ultimate goal</span>
          <p className="display about-goal-text">
            Make every fundraiser feel like a <em>live event</em>, and make every single bid count.
          </p>
          <p className="muted">
            Most auction tools are forms and spreadsheets. We want the energy of a packed room, with the guarantees of a
            bank: nobody's bid disappears in the crush, nobody snipes in the last second, and every dollar raised is
            visible to the people who raised it.
          </p>
        </motion.div>

        <div className="about-pillars">
          {PILLARS.map((p, i) => (
            <motion.article
              key={p.title}
              className="about-pillar"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25 + i * 0.08, duration: 0.5 }}
            >
              <span className="about-icon">
                <p.icon size={20} />
              </span>
              <h3>{p.title}</h3>
              <p>{p.body}</p>
            </motion.article>
          ))}
        </div>

        <div className="about-foot">
          <div className="row gap-12">
            <HandHeart size={20} className="about-heart" />
            <p className="muted">
              No ads, no trackers, no analytics. BidWave only asks for a username and a display name, and that is all it
              stores about you.
            </p>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => openHelp()}>
            Read the user manual
          </button>
        </div>
      </div>
    </Modal>
  );
}
