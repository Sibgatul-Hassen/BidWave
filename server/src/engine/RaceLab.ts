import { defaultEngineConfig } from '../config.ts';
import { BoundedExecutor } from '../concurrency/BoundedExecutor.ts';
import { KeyedMutex, NoLock } from '../concurrency/KeyedMutex.ts';
import { makeLot, MemoryLotStore } from '../store/MemoryLotStore.ts';
import { BidEngine, type BidResult } from './BidEngine.ts';

export type LabMode = 'NAIVE' | 'VERSION_ONLY' | 'SAFE';

export interface LabModeResult {
  mode: LabMode;
  title: string;
  description: string;
  attempts: number;
  accepted: number;
  rejectedTooLow: number;
  conflicts: number;
  finalPriceCents: number;
  highestAcceptedCents: number;
  /** Accepted bids that ended up overwritten by a lower price: the lost updates. */
  lostUpdates: number;
  /** Commits where the price went down or stayed flat; must be 0 in a correct engine. */
  priceRegressions: number;
  /** Accepted bids actually stored (must equal `accepted`). */
  storedAccepted: number;
  consistent: boolean;
  durationMs: number;
}

export interface LabReport {
  bidders: number;
  bidsPerBidder: number;
  latencyMs: number;
  results: LabModeResult[];
}

const MODES: { mode: LabMode; title: string; description: string; lock: boolean; version: boolean }[] = [
  {
    mode: 'NAIVE',
    title: 'No protection',
    description: 'Read, compare, write with nothing in between. Concurrent bids read the same stale price and overwrite each other.',
    lock: false,
    version: false,
  },
  {
    mode: 'VERSION_ONLY',
    title: 'Database version check only',
    description: 'Optimistic locking catches every collision, but colliding bids are bounced back to the bidder as conflicts.',
    lock: false,
    version: true,
  },
  {
    mode: 'SAFE',
    title: 'BidWave engine: per-lot lock + version check',
    description: 'Bids on one lot queue in arrival order. Nothing is lost, and nobody is bounced for a race they did not cause.',
    lock: true,
    version: true,
  },
];

function shuffle<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j]!, items[i]!];
  }
  return items;
}

/**
 * The Concurrency Lab: fires the same burst of simultaneous bids at one lot
 * three times, through the *real* BidEngine code, with the safety layers
 * switched on and off. It turns "we prevent race conditions" into a number on
 * screen: the lost-update count drops from many to exactly zero.
 */
export async function runRaceLab(opts: { bidders?: number; bidsPerBidder?: number; latencyMs?: number } = {}): Promise<LabReport> {
  const bidders = Math.min(Math.max(opts.bidders ?? 40, 2), 200);
  const bidsPerBidder = Math.min(Math.max(opts.bidsPerBidder ?? 5, 1), 20);
  const latencyMs = Math.min(Math.max(opts.latencyMs ?? 6, 0), 50);
  const total = bidders * bidsPerBidder;
  const starting = 10_000;
  const increment = 100;

  // The same bid amounts for every mode, so the comparison is fair.
  const amounts = shuffle(Array.from({ length: total }, (_, i) => starting + (i + 1) * increment));
  const plan = amounts.map((amountCents, i) => ({ bidderId: 1000 + (i % bidders), amountCents }));

  const results: LabModeResult[] = [];
  for (const spec of MODES) {
    const store = new MemoryLotStore({ latencyMs, checkVersion: spec.version });
    store.put(makeLot({ id: 1, starting_cents: starting, current_cents: starting, min_increment_cents: increment }));
    const engine = new BidEngine({
      store,
      locks: spec.lock ? new KeyedMutex() : new NoLock(),
      executor: new BoundedExecutor(256, 100_000),
      config: { ...defaultEngineConfig, velocityMaxAttempts: Number.MAX_SAFE_INTEGER },
    });

    const started = performance.now();
    const outcomes: BidResult[] = await Promise.all(plan.map((p) => engine.placeBid(1, p.bidderId, p.amountCents)));
    const durationMs = Math.round(performance.now() - started);

    const lot = store.lots.get(1)!;
    const acceptedInCommitOrder = store.bids.filter((b) => b.accepted).map((b) => b.amountCents);
    const highestAccepted = acceptedInCommitOrder.reduce((max, a) => Math.max(max, a), starting);
    let regressions = 0;
    for (let i = 1; i < acceptedInCommitOrder.length; i++) {
      if (acceptedInCommitOrder[i]! <= acceptedInCommitOrder[i - 1]!) regressions++;
    }
    const accepted = outcomes.filter((o) => o.status === 'ACCEPTED').length;
    const lostUpdates = acceptedInCommitOrder.filter((a) => a > lot.current_cents).length;

    results.push({
      mode: spec.mode,
      title: spec.title,
      description: spec.description,
      attempts: total,
      accepted,
      rejectedTooLow: outcomes.filter((o) => o.status === 'REJECTED' && (o.code === 'TOO_LOW' || o.code === 'INVALID')).length,
      conflicts: outcomes.filter((o) => o.status === 'REJECTED' && o.code === 'CONFLICT').length,
      finalPriceCents: lot.current_cents,
      highestAcceptedCents: highestAccepted,
      lostUpdates,
      priceRegressions: regressions,
      storedAccepted: acceptedInCommitOrder.length,
      consistent: lostUpdates === 0 && regressions === 0 && lot.current_cents === highestAccepted && acceptedInCommitOrder.length === accepted,
      durationMs,
    });
  }
  return { bidders, bidsPerBidder, latencyMs, results };
}
