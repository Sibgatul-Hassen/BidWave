import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultEngineConfig } from '../src/config.ts';
import { BoundedExecutor } from '../src/concurrency/BoundedExecutor.ts';
import { KeyedMutex } from '../src/concurrency/KeyedMutex.ts';
import type { LotRow } from '../src/domain/types.ts';
import { BidEngine } from '../src/engine/BidEngine.ts';
import type { DomainEvent } from '../src/engine/events.ts';
import type { FraudGuard } from '../src/engine/FraudDetector.ts';
import { makeLot, MemoryLotStore } from '../src/store/MemoryLotStore.ts';
import { DutchAuction, EnglishAuction, SealedBidAuction } from '../src/strategies/index.ts';

function setup(lot: Partial<LotRow> & { id: number }, opts: { now?: number; fraud?: FraudGuard } = {}) {
  let now = opts.now ?? Date.now();
  const store = new MemoryLotStore();
  store.put(makeLot(lot));
  const events: DomainEvent[] = [];
  const engine = new BidEngine({
    store,
    locks: new KeyedMutex(),
    executor: new BoundedExecutor(8, 100),
    config: { ...defaultEngineConfig },
    clock: () => now,
    publish: (e) => events.push(e),
    fraud: opts.fraud,
  });
  return { store, engine, events, setNow: (t: number) => (now = t), lot: () => store.lots.get(lot.id)! };
}

describe('English auction rules', () => {
  test('first bid may equal the starting price; later bids need the increment', async () => {
    const { engine, lot } = setup({ id: 1, starting_cents: 10_000, current_cents: 10_000, min_increment_cents: 500 });
    assert.equal((await engine.placeBid(1, 2, 10_000)).status, 'ACCEPTED');
    const low = await engine.placeBid(1, 3, 10_400);
    assert.equal(low.status, 'REJECTED');
    assert.equal(low.status === 'REJECTED' && low.code, 'TOO_LOW');
    assert.equal(low.status === 'REJECTED' && low.minNextCents, 10_500);
    assert.equal((await engine.placeBid(1, 3, 10_500)).status, 'ACCEPTED');
    assert.equal(lot().current_cents, 10_500);
    assert.equal(lot().current_bidder_id, 3);
  });

  test('the current leader cannot accidentally outbid themselves', async () => {
    const { engine } = setup({ id: 1 });
    await engine.placeBid(1, 2, 10_000);
    const again = await engine.placeBid(1, 2, 20_000);
    assert.equal(again.status === 'REJECTED' && again.code, 'INVALID');
  });

  test('sellers cannot bid on their own lot, and the attempt is flagged', async () => {
    const flagged: number[] = [];
    const fraud: FraudGuard = { checkVelocity: () => true, flagSelfBid: (bidder) => flagged.push(bidder) };
    const { engine } = setup({ id: 1, seller_id: 7 }, { fraud });
    const result = await engine.placeBid(1, 7, 20_000);
    assert.equal(result.status === 'REJECTED' && result.code, 'SELF_BID');
    assert.deepEqual(flagged, [7]);
  });

  test('closed, expired and not-yet-open lots reject bids', async () => {
    const now = Date.now();
    const closed = setup({ id: 1, status: 'CLOSED' }, { now });
    assert.equal((await closed.engine.placeBid(1, 2, 20_000)).status, 'REJECTED');
    const expired = setup({ id: 1, ends_at: now - 1 }, { now });
    assert.equal((await expired.engine.placeBid(1, 2, 20_000)).status, 'REJECTED');
    const scheduled = setup({ id: 1, status: 'SCHEDULED', starts_at: now + 60_000 }, { now });
    const r = await scheduled.engine.placeBid(1, 2, 20_000);
    assert.equal(r.status === 'REJECTED' && r.code, 'NOT_ACTIVE');
  });

  test('velocity guard throttles a bidder hammering one lot', async () => {
    let allowed = 2;
    const fraud: FraudGuard = { checkVelocity: () => allowed-- > 0, flagSelfBid: () => {} };
    const { engine } = setup({ id: 1, min_increment_cents: 100 }, { fraud });
    assert.equal((await engine.placeBid(1, 2, 10_000)).status, 'ACCEPTED');
    assert.equal((await engine.placeBid(1, 3, 10_100)).status, 'ACCEPTED');
    const third = await engine.placeBid(1, 2, 10_200);
    assert.equal(third.status === 'REJECTED' && third.code, 'TOO_FAST');
  });

  test('rejects non-integer, zero and absurd amounts before touching the lot', async () => {
    const { engine } = setup({ id: 1 });
    for (const bad of [0, -5, 12.5, Number.NaN, 1e12]) {
      const r = await engine.placeBid(1, 2, bad);
      assert.equal(r.status === 'REJECTED' && r.code, 'INVALID', `amount ${bad}`);
    }
  });
});

describe('Anti-sniping', () => {
  test('a bid in the final 10 seconds extends the lot by 30 seconds and announces it', async () => {
    const now = 1_000_000_000_000;
    const { engine, lot, events } = setup({ id: 1, ends_at: now + 8_000, starts_at: now - 60_000 }, { now });
    const result = await engine.placeBid(1, 2, 10_000);
    assert.equal(result.status === 'ACCEPTED' && result.extended, true);
    assert.equal(lot().ends_at, now + 38_000);
    assert.equal(lot().extensions, 1);
    const bidEvent = events.find((e) => e.kind === 'bid');
    assert.equal(bidEvent?.kind === 'bid' && bidEvent.extended, true);
  });

  test('a bid with plenty of time left does not extend', async () => {
    const now = 1_000_000_000_000;
    const { engine, lot } = setup({ id: 1, ends_at: now + 60_000, starts_at: now - 1 }, { now });
    await engine.placeBid(1, 2, 10_000);
    assert.equal(lot().ends_at, now + 60_000);
  });

  test('extensions are capped', async () => {
    const now = 1_000_000_000_000;
    const { engine, lot } = setup({ id: 1, ends_at: now + 5_000, starts_at: now - 1, extensions: 20 }, { now });
    await engine.placeBid(1, 2, 10_000);
    assert.equal(lot().ends_at, now + 5_000);
  });
});

describe('Dutch auction', () => {
  test('the price steps down on the clock and stops at the floor', () => {
    const dutch = new DutchAuction();
    const lot = makeLot({ id: 1, strategy: 'DUTCH', starting_cents: 10_000, floor_cents: 4_000, drop_cents: 1_000, drop_interval_ms: 10_000, starts_at: 0 });
    assert.equal(dutch.askingPrice(lot, 0), 10_000);
    assert.equal(dutch.askingPrice(lot, 9_999), 10_000);
    assert.equal(dutch.askingPrice(lot, 25_000), 8_000);
    assert.equal(dutch.askingPrice(lot, 999_999), 4_000);
    assert.equal(dutch.nextDropAt(lot, 25_000), 30_000);
    assert.equal(dutch.nextDropAt(lot, 999_999), null);
  });

  test('the first bidder at the current price wins instantly and pays the clock price', async () => {
    const now = 1_000_000_000_000;
    const { engine, lot, events } = setup(
      { id: 1, strategy: 'DUTCH', starting_cents: 10_000, floor_cents: 4_000, drop_cents: 1_000, drop_interval_ms: 10_000, starts_at: now - 21_000 },
      { now },
    );
    const result = await engine.placeBid(1, 5, 9_500); // asking is 8 000; overpaying is clamped
    assert.equal(result.status === 'ACCEPTED' && result.amountCents, 8_000);
    assert.equal(lot().status, 'CLOSED');
    assert.equal(lot().winner_id, 5);
    assert.ok(events.some((e) => e.kind === 'closed'));
    const late = await engine.placeBid(1, 6, 9_000);
    assert.equal(late.status, 'REJECTED');
  });
});

describe('Sealed-bid (Vickrey) auction', () => {
  test('winner pays the second-highest bid; bids can only be raised', async () => {
    const now = 1_000_000_000_000;
    const { engine, store, setNow, lot } = setup(
      { id: 1, strategy: 'SEALED', starting_cents: 5_000, current_cents: 5_000, min_increment_cents: 100, starts_at: now - 1_000, ends_at: now + 60_000 },
      { now },
    );
    assert.equal((await engine.placeBid(1, 2, 9_000)).status, 'ACCEPTED');
    assert.equal((await engine.placeBid(1, 3, 7_000)).status, 'ACCEPTED');
    assert.equal((await engine.placeBid(1, 4, 6_000)).status, 'ACCEPTED');
    const lower = await engine.placeBid(1, 3, 6_500);
    assert.equal(lower.status === 'REJECTED' && lower.code, 'TOO_LOW', 'a sealed bid can only go up');
    assert.equal((await engine.placeBid(1, 3, 8_000)).status, 'ACCEPTED');

    setNow(now + 61_000);
    const closed = await engine.closeIfExpired(1);
    assert.ok(closed);
    assert.equal(lot().winner_id, 2);
    assert.equal(lot().final_cents, 8_000, 'pays the runner-up price, not their own 9 000');
    assert.equal((await store.standings(1)).length, 3);
  });

  test('a lone sealed bidder pays the starting price', () => {
    const sealed = new SealedBidAuction();
    const lot = makeLot({ id: 1, strategy: 'SEALED', starting_cents: 5_000 });
    assert.deepEqual(sealed.resolve(lot, [{ bidderId: 9, bestCents: 12_000, firstBidId: 1 }]), { winnerId: 9, finalCents: 5_000 });
    assert.deepEqual(sealed.resolve(lot, []), { winnerId: null, finalCents: null });
  });
});

describe('Closing lots', () => {
  test('closeIfExpired resolves an English winner exactly once', async () => {
    const now = 1_000_000_000_000;
    const { engine, setNow, events } = setup({ id: 1, starts_at: now - 1_000, ends_at: now + 60_000 }, { now });
    await engine.placeBid(1, 2, 10_000);
    await engine.placeBid(1, 3, 11_000);
    assert.equal(await engine.closeIfExpired(1), null, 'not expired yet');
    setNow(now + 60_000);
    const [a, b] = await Promise.all([engine.closeIfExpired(1), engine.closeIfExpired(1)]);
    const closed = a ?? b;
    assert.ok(closed && (a === null || b === null), 'two racing close calls close it once');
    assert.equal(closed.winner_id, 3);
    assert.equal(closed.final_cents, 11_000);
    assert.equal(events.filter((e) => e.kind === 'closed').length, 1);
  });

  test('a lot with no bids closes without a winner', () => {
    const english = new EnglishAuction();
    assert.deepEqual(english.resolve(makeLot({ id: 1 })), { winnerId: null, finalCents: null });
  });
});
