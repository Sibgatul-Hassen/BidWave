import { OverloadedError } from '../domain/errors.ts';

export interface ExecutorStats {
  concurrency: number;
  capacity: number;
  active: number;
  queued: number;
  peakActive: number;
  peakQueued: number;
  completed: number;
  failed: number;
  rejected: number;
}

interface Job {
  task: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

/**
 * A bounded worker pool for bid processing: the JavaScript counterpart of
 * `Executors.newFixedThreadPool(n)` backed by a bounded queue.
 *
 * - At most `concurrency` bid tasks run at once, so a burst of traffic can
 *   never open an unbounded number of database transactions.
 * - At most `capacity` tasks may wait. Beyond that we fail fast with
 *   OverloadedError (HTTP 503). That is back-pressure, not silent queuing
 *   that would let latency grow without limit.
 */
export class BoundedExecutor {
  readonly concurrency: number;
  readonly capacity: number;
  #queue: Job[] = [];
  #active = 0;
  #peakActive = 0;
  #peakQueued = 0;
  #completed = 0;
  #failed = 0;
  #rejected = 0;

  constructor(concurrency: number, capacity: number) {
    if (concurrency < 1) throw new RangeError('concurrency must be at least 1');
    if (capacity < 0) throw new RangeError('capacity must not be negative');
    this.concurrency = concurrency;
    this.capacity = capacity;
  }

  submit<T>(task: () => Promise<T>): Promise<T> {
    if (this.#active >= this.concurrency && this.#queue.length >= this.capacity) {
      this.#rejected++;
      return Promise.reject(new OverloadedError());
    }
    return new Promise<T>((resolve, reject) => {
      this.#queue.push({ task, resolve: resolve as (value: unknown) => void, reject });
      if (this.#queue.length > this.#peakQueued) this.#peakQueued = this.#queue.length;
      this.#drain();
    });
  }

  #drain(): void {
    while (this.#active < this.concurrency && this.#queue.length > 0) {
      const job = this.#queue.shift()!;
      this.#active++;
      if (this.#active > this.#peakActive) this.#peakActive = this.#active;
      job
        .task()
        .then(
          (value) => {
            this.#completed++;
            job.resolve(value);
          },
          (error: unknown) => {
            this.#failed++;
            job.reject(error);
          },
        )
        .finally(() => {
          this.#active--;
          this.#drain();
        });
    }
  }

  stats(): ExecutorStats {
    return {
      concurrency: this.concurrency,
      capacity: this.capacity,
      active: this.#active,
      queued: this.#queue.length,
      peakActive: this.#peakActive,
      peakQueued: this.#peakQueued,
      completed: this.#completed,
      failed: this.#failed,
      rejected: this.#rejected,
    };
  }
}
