import type { LotRow } from '../domain/types.ts';
import type { SqliteLotStore } from '../store/SqliteLotStore.ts';
import { DutchAuction } from '../strategies/DutchAuction.ts';
import type { BidEngine } from './BidEngine.ts';
import type { Publish } from './events.ts';

/**
 * The auction house's heartbeat.
 * On every tick it:
 *  - opens scheduled lots whose start time has arrived,
 *  - closes expired lots and resolves their winners (via the engine, under the lot lock),
 *  - announces Dutch price drops the moment the clock crosses a step.
 */
export class AuctionClock {
  readonly #engine: BidEngine;
  readonly #store: SqliteLotStore;
  readonly #publish: Publish;
  readonly #clock: () => number;
  readonly #onClosed: (lot: LotRow) => void;
  readonly #dutch = new DutchAuction();
  readonly #lastAsk = new Map<number, number>();
  #timer: NodeJS.Timeout | null = null;
  #ticking = false;

  constructor(opts: {
    engine: BidEngine;
    store: SqliteLotStore;
    publish: Publish;
    clock?: () => number;
    onClosed?: (lot: LotRow) => void;
  }) {
    this.#engine = opts.engine;
    this.#store = opts.store;
    this.#publish = opts.publish;
    this.#clock = opts.clock ?? Date.now;
    this.#onClosed = opts.onClosed ?? (() => {});
  }

  start(intervalMs = 500): void {
    if (this.#timer) return;
    this.#timer = setInterval(() => void this.tick(), intervalMs);
    this.#timer.unref();
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async tick(): Promise<void> {
    if (this.#ticking) return; // never let a slow tick overlap the next one
    this.#ticking = true;
    try {
      const now = this.#clock();
      for (const id of this.#store.idsDueToOpen(now)) await this.#engine.openIfDue(id);
      for (const id of this.#store.idsExpired(now)) {
        const closed = await this.#engine.closeIfExpired(id);
        if (closed) {
          this.#lastAsk.delete(id);
          this.#onClosed(closed);
        }
      }
      for (const lot of this.#store.activeDutch()) {
        const ask = this.#dutch.askingPrice(lot, now);
        if (this.#lastAsk.get(lot.id) !== ask) {
          const firstSighting = !this.#lastAsk.has(lot.id);
          this.#lastAsk.set(lot.id, ask);
          if (!firstSighting) {
            this.#publish({ kind: 'price', lot, askingCents: ask, nextDropAt: this.#dutch.nextDropAt(lot, now) });
          }
        }
      }
    } catch (error) {
      console.error('[clock] tick failed:', error instanceof Error ? error.message : error);
    } finally {
      this.#ticking = false;
    }
  }
}
