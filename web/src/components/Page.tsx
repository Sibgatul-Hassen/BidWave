import { motion } from 'motion/react';
import { useEffect, type ReactNode } from 'react';

/** Every route renders inside a Page, which gives route changes their soft blur-and-rise transition. */
export function Page({ children, className = '', title }: { children: ReactNode; className?: string; title?: string }) {
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);
  useEffect(() => {
    document.title = title ? `${title} · BidWave` : 'BidWave · Live auctions that make waves';
  }, [title]);
  return (
    <motion.main
      id="main"
      tabIndex={-1}
      className={`page ${className}`}
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -10 }}
      transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.main>
  );
}
