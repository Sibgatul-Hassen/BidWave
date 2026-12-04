import { useEffect, useState } from 'react';

/**
 * Countdowns must agree across every phone and the projector, so we track
 * the offset between this device's clock and the server's. Every API
 * response and WebSocket message carries `now`. We keep a smoothed offset so a
 * single slow response cannot make countdowns jump.
 */
let offset = 0;
let samples = 0;

export function syncServerTime(serverNow: unknown): void {
  if (typeof serverNow !== 'number' || !Number.isFinite(serverNow)) return;
  const sample = serverNow - Date.now();
  offset = samples === 0 ? sample : offset * 0.8 + sample * 0.2;
  samples++;
}

export const serverNow = (): number => Date.now() + offset;

/** Re-renders every `intervalMs` with the server-synchronised time. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = window.setInterval(() => setNow(serverNow()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
