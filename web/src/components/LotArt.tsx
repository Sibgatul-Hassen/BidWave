import { useId, useMemo, type ReactNode } from 'react';

/** Small, fast, seedable PRNG, so the same lot always gets the same artwork. */
function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES = [
  { bg: ['#0c1c34', '#16305a'], a: '#ff6a3d', b: '#6ef2cf', c: '#f6c65b' },
  { bg: ['#1d1020', '#352039'], a: '#ff8a5b', b: '#f6c65b', c: '#86b8ff' },
  { bg: ['#062322', '#0f403b'], a: '#6ef2cf', b: '#f6c65b', c: '#ff6a3d' },
  { bg: ['#121a31', '#232f55'], a: '#86b8ff', b: '#ff6a3d', c: '#6ef2cf' },
  { bg: ['#24160b', '#3e2713'], a: '#f6c65b', b: '#ff6a3d', c: '#6ef2cf' },
  { bg: ['#0e1426', '#1a1f3d'], a: '#ff6a3d', b: '#86b8ff', c: '#f6c65b' },
];

const W = 400;
const H = 300;

function wavePath(baseY: number, amp: number, freq: number, phase: number) {
  let d = `M0 ${H} L0 ${baseY}`;
  for (let x = 0; x <= W; x += 10) {
    const y = baseY + Math.sin((x / W) * Math.PI * 2 * freq + phase) * amp + Math.sin((x / W) * Math.PI * 7 + phase * 2) * amp * 0.18;
    d += ` L${x} ${y.toFixed(1)}`;
  }
  return `${d} L${W} ${H} Z`;
}

/**
 * Generative "poster" artwork for a lot. Five compositions and six palettes,
 * all drawn from the brand colours, chosen and varied by the lot's seed.
 * There are no stock photos and no external requests, and every lot looks distinct.
 */
export function LotArt({ seed, variant, title, className = '' }: { seed: number; variant?: number; title?: string; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const art = useMemo(() => {
    const rand = mulberry32(seed || 1);
    const palette = PALETTES[Math.floor(rand() * PALETTES.length)]!;
    // The composition follows the lot id when given, so neighbouring lots never share a layout.
    const roll = Math.floor(rand() * 5);
    const kind = variant != null ? Math.abs(variant) % 5 : roll;
    return { palette, kind, r: Array.from({ length: 48 }, () => rand()) };
  }, [seed, variant]);
  const { palette: p, kind, r } = art;

  let body: ReactNode;
  switch (kind) {
    case 0: {
      // Horizon: a low sun over striped water.
      const sunX = 90 + r[0]! * 220;
      const sunR = 54 + r[1]! * 40;
      const horizon = 150 + r[2]! * 40;
      body = (
        <>
          <circle cx={sunX} cy={horizon} r={sunR} fill={`url(#${uid}sun)`} />
          <rect x="0" y={horizon} width={W} height={H - horizon} fill={p.bg[0]} opacity="0.92" />
          {Array.from({ length: 9 }, (_, i) => (
            <rect
              key={i}
              x={sunX - sunR * (1 - i * 0.08) + r[3 + i]! * 12}
              y={horizon + 10 + i * 13}
              width={sunR * 2 * (1 - i * 0.08)}
              height={4 - i * 0.25}
              rx="2"
              fill={p.a}
              opacity={0.75 - i * 0.07}
            />
          ))}
          <line x1="0" y1={horizon} x2={W} y2={horizon} stroke={p.c} strokeOpacity="0.5" />
        </>
      );
      break;
    }
    case 1: {
      // Tide bands: layered sine waves.
      const colours = [p.c, p.b, p.a, p.bg[1], p.a];
      body = colours.map((c, i) => (
        <path
          key={i}
          d={wavePath(80 + i * 42 + r[i]! * 14, 10 + r[i + 5]! * 18, 1 + Math.round(r[i + 10]! * 2), r[i + 15]! * 6)}
          fill={c}
          opacity={i === 3 ? 0.9 : 0.55 + i * 0.08}
        />
      ));
      break;
    }
    case 2: {
      // Orbits: offset rings around a bright core.
      const cx = 140 + r[0]! * 120;
      const cy = 110 + r[1]! * 80;
      body = (
        <>
          {Array.from({ length: 7 }, (_, i) => (
            <circle
              key={i}
              cx={cx + i * (r[2]! * 9 - 4)}
              cy={cy + i * (r[3]! * 7 - 3)}
              r={26 + i * 26}
              fill="none"
              stroke={i % 3 === 0 ? p.a : i % 3 === 1 ? p.b : p.c}
              strokeOpacity={0.75 - i * 0.08}
              strokeWidth={i === 0 ? 3 : 1.4}
            />
          ))}
          <circle cx={cx} cy={cy} r="18" fill={p.a} />
          <circle cx={cx + 90 + r[4]! * 60} cy={cy - 50 + r[5]! * 40} r="6" fill={p.c} />
        </>
      );
      break;
    }
    case 3: {
      // Dot field: a grid of discs with one highlighted.
      const cols = 8;
      const rows = 6;
      const hi = Math.floor(r[0]! * cols * rows);
      body = Array.from({ length: cols * rows }, (_, i) => {
        const x = 30 + (i % cols) * 48;
        const y = 28 + Math.floor(i / cols) * 48;
        const size = 5 + r[(i % 40) + 2]! * 13;
        return <circle key={i} cx={x} cy={y} r={i === hi ? 20 : size} fill={i === hi ? p.a : i % 5 === 0 ? p.b : p.c} opacity={i === hi ? 1 : 0.28 + r[(i + 7) % 48]! * 0.5} />;
      });
      break;
    }
    default: {
      // Arches: nested Bauhaus-style arches.
      const baseX = 60 + r[0]! * 140;
      body = (
        <>
          {[0, 1, 2, 3].map((i) => {
            const w = 220 - i * 46;
            const x = baseX + i * 23;
            const top = 60 + i * 24;
            return <path key={i} d={`M${x} ${H} V${top + w / 2} A${w / 2} ${w / 2} 0 0 1 ${x + w} ${top + w / 2} V${H} Z`} fill={[p.a, p.bg[1], p.b, p.c][i]} opacity={i === 1 ? 1 : 0.85} />;
          })}
          <circle cx={W - 70 - r[1]! * 60} cy={60 + r[2]! * 40} r={22} fill={p.c} opacity="0.9" />
        </>
      );
    }
  }

  return (
    <svg className={`lot-art ${className}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid slice" role={title ? 'img' : undefined} aria-label={title ? `Artwork for ${title}` : undefined} aria-hidden={title ? undefined : true}>
      <defs>
        <linearGradient id={`${uid}bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={p.bg[0]} />
          <stop offset="1" stopColor={p.bg[1]} />
        </linearGradient>
        <radialGradient id={`${uid}sun`}>
          <stop offset="0" stopColor={p.c} />
          <stop offset="1" stopColor={p.a} />
        </radialGradient>
        <radialGradient id={`${uid}vig`} cx="0.5" cy="0.4" r="0.8">
          <stop offset="0.55" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.45" />
        </radialGradient>
        <filter id={`${uid}grain`}>
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed={seed % 997} />
          <feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .12 0" />
        </filter>
      </defs>
      <rect width={W} height={H} fill={`url(#${uid}bg)`} />
      {body}
      <rect width={W} height={H} filter={`url(#${uid}grain)`} />
      <rect width={W} height={H} fill={`url(#${uid}vig)`} />
    </svg>
  );
}
