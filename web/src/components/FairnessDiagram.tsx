import { Lock } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../lib/format.ts';

const LANES = [40, 100, 160, 220];
const TOKENS = 8;
const CYCLE = 6.4; // seconds for one token's full journey
const SLOT = CYCLE / TOKENS; // tokens are spaced so exactly one passes the lock per slot

// Keyframes for a token's journey: [progress 0..1, x, y-blend (0 = own lane, 1 = centre), opacity]
const PATH: [number, number, number, number][] = [
  [0, 0, 0, 0],
  [0.12, 70, 0, 1],
  [0.3, 210, 0.7, 1],
  [0.42, 290, 1, 1],
  [0.5, 330, 1, 1],
  [0.66, 470, 1, 1],
  [0.76, 530, 1, 0],
  [1, 530, 1, 0],
];

function sample(progress: number, lane: number) {
  let i = 0;
  while (i < PATH.length - 2 && progress > PATH[i + 1]![0]) i++;
  const [p0, x0, b0, o0] = PATH[i]!;
  const [p1, x1, b1, o1] = PATH[i + 1]!;
  const t = p1 === p0 ? 0 : Math.min(1, Math.max(0, (progress - p0) / (p1 - p0)));
  const ease = t * t * (3 - 2 * t);
  const blend = b0 + (b1 - b0) * ease;
  return { x: x0 + (x1 - x0) * ease, y: lane + (130 - lane) * blend, opacity: o0 + (o1 - o0) * ease };
}

/**
 * Animated explainer of the bid engine. Bids arrive from many phones at once
 * (four lanes), queue in arrival order at the lot's lock, pass through one at
 * a time, and the ledger's price and version step up once per bid. It is the
 * KeyedMutex, drawn. It is driven by its own animation clock, pauses when
 * off-screen, and stays still for reduced-motion users.
 */
export function FairnessDiagram() {
  const reduce = useReducedMotion();
  const hostRef = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState(CYCLE * 0.62);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const io = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    io.observe(host);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduce || !visible) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      setTime((t) => t + (now - last) / 1000);
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduce, visible]);

  const passed = Math.floor((time - CYCLE * 0.5) / SLOT); // tokens that have cleared the lock so far
  const step = ((passed % 9) + 9) % 9;
  const price = 24_000 + step * 1_000;
  const version = 41 + step;
  const lockPulse = Math.max(0, 1 - (((time - CYCLE * 0.5) % SLOT) + SLOT) % SLOT / 0.35);

  return (
    <div className="fair-diagram" ref={hostRef} aria-hidden>
      <svg viewBox="0 0 640 260" className="fair-svg">
        <defs>
          <linearGradient id="fair-lane" x1="0" x2="1">
            <stop offset="0" stopColor="#86b8ff" stopOpacity="0" />
            <stop offset="1" stopColor="#86b8ff" stopOpacity="0.35" />
          </linearGradient>
        </defs>
        {LANES.map((y) => (
          <path key={y} d={`M10 ${y} C 170 ${y}, 220 130, 330 130`} stroke="url(#fair-lane)" strokeWidth="1.5" fill="none" strokeDasharray="4 6" />
        ))}
        <path d="M330 130 H 470" stroke="#6ef2cf" strokeOpacity="0.45" strokeWidth="2" />
        {!reduce &&
          Array.from({ length: TOKENS }, (_, i) => {
            const lane = LANES[i % LANES.length]!;
            const progress = ((((time - i * SLOT) % CYCLE) + CYCLE) % CYCLE) / CYCLE;
            const { x, y, opacity } = sample(progress, lane);
            const colour = i % 2 ? '#ff6a3d' : '#6ef2cf';
            return (
              <g key={i} transform={`translate(${x.toFixed(1)} ${y.toFixed(1)})`} opacity={opacity}>
                <rect x="-26" y="-12" width="52" height="24" rx="12" fill={colour} fillOpacity="0.16" stroke={colour} />
                <text x="0" y="4" textAnchor="middle" fontSize="11" fontFamily="JetBrains Mono Variable, monospace" fill="#edf3fa">
                  bid
                </text>
              </g>
            );
          })}
      </svg>
      <div className="fair-lock" style={{ boxShadow: `0 0 0 ${lockPulse * 10}px rgba(255, 106, 61, ${0.22 * lockPulse})`, scale: 1 + lockPulse * 0.1 }}>
        <Lock size={20} />
      </div>
      <div className="fair-ledger">
        <span className="eyebrow">Lot #12 ledger</span>
        <motion.span key={price} className="mono fair-price" initial={reduce ? false : { y: 14, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
          {formatMoney(price)}
        </motion.span>
        <span className="mono subtle">version {version}</span>
      </div>
      <div className="fair-labels">
        <span>Phones, all at once</span>
        <span>One lock per lot</span>
        <span>Committed in order</span>
      </div>
    </div>
  );
}
