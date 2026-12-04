import { CircleQuestionMark } from 'lucide-react';
import { useUI } from '../lib/ui.tsx';

export function Footer() {
  const { openAbout, openHelp } = useUI();
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-left">
          <span className="copy">
            <span aria-hidden>©</span>
            <span className="sr-only">Copyright</span> {year} BidWave
          </span>
          <span className="tagline">Every bid makes a wave.</span>
        </div>
        <div className="footer-right">
          <button type="button" className="link" onClick={openAbout} aria-haspopup="dialog">
            About
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => openHelp()}
            aria-haspopup="dialog"
            aria-label="Help: open the user manual"
            title="Help: user manual"
          >
            <CircleQuestionMark size={18} />
          </button>
        </div>
      </div>
    </footer>
  );
}
