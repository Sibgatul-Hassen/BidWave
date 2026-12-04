/**
 * One FIFO lock per key (per auction lot).
 *
 * JavaScript runs on one thread, but every `await` between "read the highest
 * bid" and "write the new highest bid" is a point where another request can
 * run, which is exactly the lost-update race from the threaded bank-account
 * problem. A per-key lock closes that window. Bids on *different* lots never
 * wait on each other, so throughput scales with the number of live lots
 * (one global lock would serialise the whole auction house).
 *
 * Implementation: each key maps to the tail of a promise chain. A caller
 * appends itself to the tail, waits for its predecessor, runs, then releases.
 * That gives strict arrival-order (FIFO) fairness, so no bidder can be starved.
 */
export interface Lock {
  run<T>(key: number | string, task: () => Promise<T>): Promise<T>;
}

export interface MutexStats {
  /** Keys that currently have a holder or waiters. */
  activeKeys: number;
  /** Total acquisitions. */
  acquisitions: number;
  /** Acquisitions that had to wait for someone else (contention). */
  contended: number;
  /** Deepest queue observed on any single key. */
  peakQueueDepth: number;
}

export class KeyedMutex implements Lock {
  #tails = new Map<number | string, Promise<void>>();
  #depth = new Map<number | string, number>();
  #acquisitions = 0;
  #contended = 0;
  #peakQueueDepth = 0;

  async run<T>(key: number | string, task: () => Promise<T>): Promise<T> {
    const previous = this.#tails.get(key);
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = (previous ?? Promise.resolve()).then(() => mine);
    this.#tails.set(key, tail);

    const depth = (this.#depth.get(key) ?? 0) + 1;
    this.#depth.set(key, depth);
    this.#acquisitions++;
    if (previous) this.#contended++;
    if (depth > this.#peakQueueDepth) this.#peakQueueDepth = depth;

    if (previous) await previous;
    try {
      return await task();
    } finally {
      const remaining = (this.#depth.get(key) ?? 1) - 1;
      if (remaining === 0) this.#depth.delete(key);
      else this.#depth.set(key, remaining);
      // Only the last holder in the chain removes the key, so the map never grows unbounded.
      if (this.#tails.get(key) === tail) this.#tails.delete(key);
      release();
    }
  }

  stats(): MutexStats {
    return {
      activeKeys: this.#tails.size,
      acquisitions: this.#acquisitions,
      contended: this.#contended,
      peakQueueDepth: this.#peakQueueDepth,
    };
  }
}

/** A "lock" that does nothing. Used only by the Concurrency Lab to demonstrate the race. */
export class NoLock implements Lock {
  run<T>(_key: number | string, task: () => Promise<T>): Promise<T> {
    return task();
  }
}
