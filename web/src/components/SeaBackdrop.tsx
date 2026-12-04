import { lazy, Suspense, useState } from 'react';
import type { HeroSceneProps } from './HeroScene.tsx';

const HeroScene = lazy(() => import('./HeroScene.tsx'));

function supportsWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

/** Animated SVG swell shown while three.js loads, or instead of it when WebGL is unavailable. */
export function WaveFallback() {
  return (
    <div className="wave-fallback" aria-hidden>
      <svg viewBox="0 0 1440 400" preserveAspectRatio="none">
        {[0, 1, 2, 3].map((i) => (
          <path
            key={i}
            className={`wf wf-${i}`}
            d="M0 220 C 180 170 360 270 540 220 S 900 170 1080 220 S 1350 270 1440 220 L1440 400 L0 400 Z"
            transform={`translate(0 ${i * 34})`}
          />
        ))}
      </svg>
    </div>
  );
}

/** The 3D sea, code-split so three.js is only downloaded on pages that use it. */
export function SeaBackdrop(props: Omit<HeroSceneProps, 'onUnsupported'>) {
  const [webgl, setWebgl] = useState(supportsWebGL);
  if (!webgl) return <WaveFallback />;
  return (
    <Suspense fallback={<WaveFallback />}>
      <HeroScene {...props} onUnsupported={() => setWebgl(false)} />
    </Suspense>
  );
}
