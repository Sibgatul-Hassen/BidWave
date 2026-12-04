import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { useRovingKeys } from './Segmented.tsx';

/**
 * Real quotes with verifiable sources. Each one ties to an idea BidWave is built on:
 * value over price, giving, and time.
 */
const QUOTES = [
  {
    text: 'Price is what you pay. Value is what you get.',
    author: 'Warren Buffett',
    source: 'Berkshire Hathaway shareholder letter, 2008, recalling a lesson from Benjamin Graham',
  },
  {
    text: 'No one has ever become poor by giving.',
    author: 'Anne Frank',
    source: '“Give!”, an essay written in hiding, 26 March 1944 (translated from Dutch)',
  },
  {
    text: 'Remember that time is money.',
    author: 'Benjamin Franklin',
    source: 'Advice to a Young Tradesman, 1748',
  },
];

const ROTATE_MS = 6500;

export function QuoteCarousel() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => setIndex((i) => (i + 1) % QUOTES.length), ROTATE_MS);
    return () => window.clearTimeout(id);
  }, [index, paused]);

  const dot = useRovingKeys(QUOTES.length, index, setIndex);
  const quote = QUOTES[index]!;
  const words = quote.text.split(' ');

  return (
    <figure
      className="quotes"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      aria-roledescription="carousel"
      aria-label="Quotes"
    >
      <span className="quotes-mark" aria-hidden>
        “
      </span>
      <div className="quotes-stage" aria-live="polite" id="quote-panel" role="tabpanel" aria-labelledby={`quote-tab-${index}`}>
        <AnimatePresence mode="wait">
          <motion.div key={index} className="quotes-slide" exit={{ opacity: 0, y: -16, filter: 'blur(6px)' }} transition={{ duration: 0.45 }}>
            <blockquote className="display quotes-text">
              {words.map((word, i) => (
                <motion.span
                  key={`${index}-${i}`}
                  className="quotes-word"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, y: 26, rotateX: -50, filter: 'blur(8px)' }}
                  animate={{ opacity: 1, y: 0, rotateX: 0, filter: 'blur(0px)' }}
                  transition={{ delay: reduce ? 0 : 0.05 * i, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
                >
                  {word}{' '}
                </motion.span>
              ))}
            </blockquote>
            <motion.figcaption
              className="quotes-caption"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: reduce ? 0 : 0.05 * words.length + 0.2, duration: 0.5 }}
            >
              <span className="quotes-author">{quote.author}</span>
              <span className="quotes-source">{quote.source}</span>
            </motion.figcaption>
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="quotes-dots" role="tablist" aria-label="Choose a quote">
        {QUOTES.map((q, i) => (
          <button
            key={q.author}
            type="button"
            role="tab"
            id={`quote-tab-${i}`}
            aria-controls="quote-panel"
            aria-selected={i === index}
            aria-label={`Quote ${i + 1} of ${QUOTES.length}: ${q.author}`}
            className="quotes-dot"
            onClick={() => setIndex(i)}
            {...dot(i)}
          >
            {i === index && !paused && (
              <motion.span className="quotes-dot-fill" initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: ROTATE_MS / 1000, ease: 'linear' }} />
            )}
            {i === index && paused && <span className="quotes-dot-fill is-full" />}
          </button>
        ))}
      </div>
    </figure>
  );
}
