import { useId } from 'react';

/**
 * The BidWave mark: a raised auction paddle carrying a "B" monogram, with two
 * motion ticks for the moment a bid goes up. It is drawn as plain SVG paths,
 * so it stays crisp from the 16 px favicon to the projector screen.
 */
export function LogoMark({ size = 36, className = 'brand-mark', title }: { size?: number; className?: string; title?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={`${id}h`} x1="12" y1="4" x2="50" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FF9466" />
          <stop offset="1" stopColor="#FF5A36" />
        </linearGradient>
        <linearGradient id={`${id}g`} x1="0" y1="38" x2="0" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#F4EADC" />
          <stop offset="1" stopColor="#C8B6A0" />
        </linearGradient>
        <radialGradient id={`${id}s`} cx="24" cy="12" r="20" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity=".45" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g transform="rotate(-12 32 34)">
        <rect x="28.25" y="37" width="7.5" height="24" rx="3.75" fill={`url(#${id}g)`} />
        <path d="M26.5 38.6h11l-1.9 4.6h-7.2z" fill="#DCCBB6" />
        <circle cx="32" cy="21.5" r="19" fill={`url(#${id}h)`} />
        <circle cx="32" cy="21.5" r="19" fill={`url(#${id}s)`} />
        <circle cx="32" cy="21.5" r="15.4" fill="none" stroke="#fff" strokeOpacity=".26" strokeWidth="1.1" />
        <path
          fill="#0B1220"
          fillRule="evenodd"
          transform="translate(32.7 21.5) scale(0.8)"
          d="M-9.25-11.25H1.25C5.75-11.25 8.25-8.65 8.25-5.25 8.25-2.85 6.95-1.25 5.15-.45 7.65.35 9.25 2.35 9.25 5.25 9.25 8.95 6.35 11.25 1.75 11.25H-9.25ZM-4.25-7.05V-2.35H.55C2.25-2.35 3.25-3.25 3.25-4.7 3.25-6.15 2.25-7.05.55-7.05ZM-4.25 1.55V7.05H1.05C3.05 7.05 4.15 6.05 4.15 4.3 4.15 2.55 3.05 1.55 1.05 1.55Z"
        />
      </g>
      <g className="ticks" stroke="#FFC46B" strokeWidth="2.6" strokeLinecap="round">
        <path d="M51.5 8.6l4.3-3.4" />
        <path d="M55.2 16.2l5.4-.9" />
      </g>
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark" aria-label="BidWave">
      <b aria-hidden>Bid</b>
      <i aria-hidden>Wave</i>
    </span>
  );
}
