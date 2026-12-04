/**
 * Per-lot live leaderboard.
 *
 * Data structures (Collections Framework equivalents):
 *  - `Map<bidderId, Entry>` (≈ HashMap) answers "what is this bidder's
 *    current best?" in O(1), so a bidder appears only once even after
 *    raising their bid many times.
 *  - `SortedList<Entry>`, an array kept in order by binary-search insertion.
 *    Finding the position is O(log n). Reading the top-k for a broadcast is
 *    O(k) with no sorting.
 *
 * Why not a heap (≈ PriorityQueue)? A heap gives O(1) peek-max but cannot
 * cheaply return the top-5 *in order* or update one bidder's entry in place.
 * Every accepted bid triggers a broadcast containing the ordered top-k, so
 * reads dominate and a sorted list is the better trade (≈ TreeMap semantics).
 */

export interface LeaderEntry {
  bidderId: number;
  amountCents: number;
  /** Id of the bid that set this entry; earlier bids rank first on ties. */
  bidId: number;
}

export class SortedList<T> {
  readonly #items: T[] = [];
  readonly #compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number) {
    this.#compare = compare;
  }

  /** Index of the first element that sorts after `item` (binary search, O(log n)). */
  #upperBound(item: T): number {
    let lo = 0;
    let hi = this.#items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.#compare(this.#items[mid]!, item) <= 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  insert(item: T): void {
    this.#items.splice(this.#upperBound(item), 0, item);
  }

  remove(item: T): boolean {
    const index = this.#items.indexOf(item);
    if (index === -1) return false;
    this.#items.splice(index, 1);
    return true;
  }

  top(k: number): T[] {
    return this.#items.slice(0, k);
  }

  get size(): number {
    return this.#items.length;
  }
}

const byAmountDesc = (a: LeaderEntry, b: LeaderEntry) => b.amountCents - a.amountCents || a.bidId - b.bidId;

export class LotLeaderboard {
  readonly #best = new Map<number, LeaderEntry>();
  readonly #ranked = new SortedList<LeaderEntry>(byAmountDesc);

  record(bidderId: number, amountCents: number, bidId: number): void {
    const existing = this.#best.get(bidderId);
    if (existing && existing.amountCents >= amountCents) return;
    if (existing) this.#ranked.remove(existing);
    const entry: LeaderEntry = { bidderId, amountCents, bidId };
    this.#best.set(bidderId, entry);
    this.#ranked.insert(entry);
  }

  top(k: number): LeaderEntry[] {
    return this.#ranked.top(k);
  }

  get bidders(): number {
    return this.#best.size;
  }
}

/** Holds one leaderboard per lot, lazily rebuilt from storage after a restart. */
export class LeaderboardService {
  readonly #boards = new Map<number, LotLeaderboard>();
  readonly #load: (lotId: number) => LeaderEntry[];

  constructor(load: (lotId: number) => LeaderEntry[]) {
    this.#load = load;
  }

  #board(lotId: number): LotLeaderboard {
    let board = this.#boards.get(lotId);
    if (!board) {
      board = new LotLeaderboard();
      for (const entry of this.#load(lotId)) board.record(entry.bidderId, entry.amountCents, entry.bidId);
      this.#boards.set(lotId, board);
    }
    return board;
  }

  record(lotId: number, bidderId: number, amountCents: number, bidId: number): void {
    this.#board(lotId).record(bidderId, amountCents, bidId);
  }

  top(lotId: number, k = 5): LeaderEntry[] {
    return this.#board(lotId).top(k);
  }

  bidderCount(lotId: number): number {
    return this.#board(lotId).bidders;
  }

  /** Drop a closed lot's board from memory; it can be rebuilt on demand. */
  evict(lotId: number): void {
    this.#boards.delete(lotId);
  }
}
