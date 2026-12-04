import { motion } from 'motion/react';
import { Link } from 'react-router';
import { LogoMark } from '../components/Logo.tsx';
import { Page } from '../components/Page.tsx';

export default function NotFound() {
  return (
    <Page title="Not found">
      <div className="container not-found">
        <motion.div animate={{ rotate: [-14, -4, -14] }} transition={{ duration: 3, repeat: Infinity, ease: 'easeInOut' }}>
          <LogoMark size={110} className="" />
        </motion.div>
        <span className="eyebrow">404 · No such lot</span>
        <h1 className="display display-l">
          This paddle went up for <em>nothing</em>.
        </h1>
        <p className="lead">The page you were looking for has closed, moved, or never existed.</p>
        <div className="row gap-12 wrap">
          <Link to="/auctions" className="btn btn-primary">
            Back to the live floor
          </Link>
          <Link to="/" className="btn btn-ghost">
            Home
          </Link>
        </div>
      </div>
    </Page>
  );
}
