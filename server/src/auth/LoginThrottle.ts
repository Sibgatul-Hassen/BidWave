export interface ThrottleOptions {
  /** Wrong passwords allowed per account inside one window before it locks. */
  maxFailures: number;
  /** Password checks allowed to run at once for one account (caps parallel guessing). */
  maxInFlight: number;
  /** How long a failure counts against the account. */
  windowMs: number;
  /** How long the account is locked once the failure limit is hit. */
  lockMs: number;
  /** Hard cap on tracked accounts, so memory stays bounded however many accounts exist. */
  maxEntries: number;
}

interface Entry {
  failures: number;
  inFlight: number;
  windowStart: number;
  lockedUntil: number;
}

export type Reservation = { allowed: true } | { allowed: false; retryAfterMs: number; locked: boolean };

export const defaultThrottleOptions: ThrottleOptions = {
  maxFailures: 5,
  maxInFlight: 10,
  windowMs: 10 * 60_000,
  lockMs: 30_000,
  maxEntries: 10_000,
};

/**
 * Per-account login throttle.
 *
 * - **Bounded memory:** it tracks only *real* accounts (the caller looks the
 *   user up first), so attacker-chosen usernames never create entries. An
 *   entry is removed as soon as it is clean, and a sweep drops expired ones.
 * - **Race-safe counting:** `reserve` and `settle` are synchronous and work
 *   on the live entry, never on a snapshot taken before the `await`. So
 *   parallel failures can no longer overwrite each other's count (the same
 *   lost-update shape the bid engine prevents).
 * - **Bounded parallel guessing:** at most `maxInFlight` password checks run
 *   at once per account. Correct logins never count as failures, so a room full
 *   of people signing in to one shared demo account at the same moment is fine.
 * - **Hard size cap:** never more than `maxEntries` accounts are tracked. At the
 *   cap we first sweep expired entries, then evict the least-recently-used
 *   *idle, unlocked* entry. Locked accounts are never evicted, so flooding
 *   the table cannot lift anyone's lock. If every entry is locked or busy, new
 *   attempts get a soft "try again in a moment" (fail closed, no memory growth).
 *   Evicting an unlocked entry forgets at most 4 failures; to exploit that,
 *   an attacker must first register and fail on thousands of real accounts
 *   (a full scrypt hash each) to win back a handful of guesses.
 * - **No IP addresses** are stored, by design.
 */
export class LoginThrottle {
  readonly #entries = new Map<number, Entry>();
  readonly #opts: ThrottleOptions;
  readonly #clock: () => number;
  #calls = 0;

  constructor(opts: ThrottleOptions = defaultThrottleOptions, clock: () => number = Date.now) {
    this.#opts = opts;
    this.#clock = clock;
  }

  /** Call before checking the password. If allowed, `settle` must follow. */
  reserve(userId: number): Reservation {
    const now = this.#clock();
    if (++this.#calls % 100 === 0) this.sweep(now);
    let entry = this.#entries.get(userId);
    if (entry && entry.lockedUntil > now) return { allowed: false, retryAfterMs: entry.lockedUntil - now, locked: true };
    if (entry) {
      // Re-insert so Map order tracks recency (least recently used first).
      this.#entries.delete(userId);
      this.#entries.set(userId, entry);
    } else {
      if (this.#entries.size >= this.#opts.maxEntries && !this.#makeRoom(now)) {
        return { allowed: false, retryAfterMs: 1_000, locked: false };
      }
      entry = { failures: 0, inFlight: 0, windowStart: now, lockedUntil: 0 };
      this.#entries.set(userId, entry);
    }
    if (now - entry.windowStart > this.#opts.windowMs) {
      entry.failures = 0;
      entry.windowStart = now;
    }
    if (entry.inFlight >= this.#opts.maxInFlight) return { allowed: false, retryAfterMs: 1_000, locked: false };
    entry.inFlight++;
    return { allowed: true };
  }

  /** Call once the password check has finished. */
  settle(userId: number, succeeded: boolean): void {
    const entry = this.#entries.get(userId);
    if (!entry) return;
    const now = this.#clock();
    entry.inFlight = Math.max(0, entry.inFlight - 1);
    if (succeeded) {
      entry.failures = 0;
    } else if (++entry.failures >= this.#opts.maxFailures) {
      entry.lockedUntil = now + this.#opts.lockMs;
      entry.windowStart = entry.lockedUntil; // a fresh window starts when the lock ends
      entry.failures = 0;
    }
    if (entry.inFlight === 0 && entry.failures === 0 && entry.lockedUntil <= now) this.#entries.delete(userId);
  }

  /** Free one slot at the cap: sweep, then evict the least-recently-used idle, unlocked entry. */
  #makeRoom(now: number): boolean {
    this.sweep(now);
    if (this.#entries.size < this.#opts.maxEntries) return true;
    for (const [id, entry] of this.#entries) {
      if (entry.inFlight === 0 && entry.lockedUntil <= now) {
        this.#entries.delete(id);
        return true;
      }
    }
    return false;
  }

  /** Drop entries that are idle, unlocked and past their window. */
  sweep(now = this.#clock()): void {
    for (const [id, entry] of this.#entries) {
      if (entry.inFlight === 0 && entry.lockedUntil <= now && now - entry.windowStart > this.#opts.windowMs) this.#entries.delete(id);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}
