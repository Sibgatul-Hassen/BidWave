import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { defaultEngineConfig } from '../src/config.ts';
import { BoundedExecutor } from '../src/concurrency/BoundedExecutor.ts';
import { KeyedMutex, NoLock } from '../src/concurrency/KeyedMutex.ts';
import { createContext } from '../src/context.ts';
import { OverloadedError } from '../src/domain/errors.ts';
import { BidEngine, type BidResult } from '../src/engine/BidEngine.ts';
import { runRaceLab } from '../src/engine/RaceLab.ts';
import { makeLot, MemoryLotStore } from '../src/store/MemoryLotStore.ts';
import { shuffled, testConfig } from './helpers.ts';

const noVelocity = { ...defaultEngineConfig, velocityMaxAttempts: Number.MAX_SAFE_INTEGER };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The invariants a race-free auction must satisfy after any burst of concurrent bids. */
function assertConsistent(acceptedInCommitOrder: number[], finalPrice: number, acceptedResults: number) {
  assert.ok(acceptedInCommitOrder.length > 0, 'at least one bid should be accepted');
  for (let i = 1; i < acceptedInCommitOrder.length; i++) {
    assert.ok(
      acceptedInCommitOrder[i]! > acceptedInCommitOrder[i - 1]!,
      `accepted bids must strictly increase: ${acceptedInCommitOrder[i - 1]} then ${acceptedInCommitOrder[i]}`,
    );
  }
  assert.equal(finalPrice, Math.max(...acceptedInCommitOrder), 'final price must equal the highest accepted bid');
  assert.equal(acceptedInCommitOrder.length, acceptedResults, 'every accepted bid is stored exactly once');
}

describe('KeyedMutex', () => {
  test('serialises tasks on the same key in arrival order (FIFO)', async () => {
    const mutex = new KeyedMutex();
    const order: number[] = [];
    await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        mutex.run('lot', async () => {
          await sleep(5 - i); // later tasks would finish first if they were not serialised
          order.push(i);
        }),
      ),
    );
    assert.deepEqual(order, [0, 1, 2, 3, 4]);
    assert.equal(mutex.stats().contended, 4);
    assert.equal(mutex.stats().activeKeys, 0, 'released keys are removed, so the map never leaks');
  });

  test('different keys run in parallel (one lock per lot, not a global lock)', async () => {
    const mutex = new KeyedMutex();
    let concurrent = 0;
    let peak = 0;
    await Promise.all(
      [1, 2, 3, 4].map((key) =>
        mutex.run(key, async () => {
          concurrent++;
          peak = Math.max(peak, concurrent);
          await sleep(20);
          concurrent--;
        }),
      ),
    );
    assert.equal(peak, 4);
  });

  test('a failing task releases the lock for the next waiter', async () => {
    const mutex = new KeyedMutex();
    const first = mutex.run('k', async () => {
      throw new Error('boom');
    });
    const second = mutex.run('k', async () => 'ok');
    await assert.rejects(first, /boom/);
    assert.equal(await second, 'ok');
  });
});

describe('BoundedExecutor', () => {
  test('never runs more than `concurrency` tasks at once', async () => {
    const executor = new BoundedExecutor(3, 100);
    let running = 0;
    let peak = 0;
    await Promise.all(
      Array.from({ length: 20 }, () =>
        executor.submit(async () => {
          running++;
          peak = Math.max(peak, running);
          await sleep(3);
          running--;
        }),
      ),
    );
    assert.equal(peak, 3);
    assert.equal(executor.stats().completed, 20);
  });

  test('pushes back with OverloadedError when the queue is full', async () => {
    const executor = new BoundedExecutor(1, 2);
    const gate = Promise.withResolvers<void>();
    const held = [executor.submit(() => gate.promise), executor.submit(async () => {}), executor.submit(async () => {})];
    await assert.rejects(executor.submit(async () => {}), OverloadedError);
    assert.equal(executor.stats().rejected, 1);
    gate.resolve();
    await Promise.all(held);
  });
});

describe('BidEngine under concurrent load', () => {
  test('500 simultaneous bids on one lot (slow async store): no lost updates', async () => {
    const store = new MemoryLotStore({ latencyMs: 3 });
    store.put(makeLot({ id: 1, starting_cents: 10_000, current_cents: 10_000, min_increment_cents: 100 }));
    const engine = new BidEngine({
      store,
      locks: new KeyedMutex(),
      executor: new BoundedExecutor(64, 10_000),
      config: noVelocity,
    });

    const amounts = shuffled(Array.from({ length: 500 }, (_, i) => 10_000 + (i + 1) * 100));
    const results: BidResult[] = await Promise.all(amounts.map((amount, i) => engine.placeBid(1, 100 + (i % 50), amount)));

    const accepted = results.filter((r) => r.status === 'ACCEPTED').length;
    const committed = store.bids.filter((b) => b.accepted).map((b) => b.amountCents);
    assertConsistent(committed, store.lots.get(1)!.current_cents, accepted);
    assert.equal(results.filter((r) => r.status === 'REJECTED' && r.code === 'CONFLICT').length, 0, 'the lock means the version check never fires');
    assert.equal(store.lots.get(1)!.version, accepted, 'one version bump per accepted bid');
  });

  test('the same burst through the real SQLite store and full service graph', async () => {
    const ctx = await createContext(testConfig({ engine: noVelocity }), { seed: false });
    const db = ctx.db;
    const now = Date.now();
    db.run("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES ('seller','Seller','x','SELLER',?)", now);
    for (let i = 0; i < 40; i++) {
      db.run("INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, 'x', 'BIDDER', ?)", `b${i}`, `Bidder ${i}`, now);
    }
    const eventId = ctx.lots.createEvent(1, { title: 'Test', cause: 'Testing', goalCents: 100_000 }).id;
    const lot = ctx.lots.createLot(
      {
        eventId,
        sellerId: 1,
        title: 'Hot lot',
        description: 'Everyone wants it',
        category: 'Art',
        strategy: 'ENGLISH',
        startingCents: 5_000,
        minIncrementCents: 100,
        durationMs: 60 * 60_000,
      },
      { publish: false },
    );

    const amounts = shuffled(Array.from({ length: 400 }, (_, i) => 5_000 + (i + 1) * 100), 7);
    const results = await Promise.all(amounts.map((amount, i) => ctx.engine.placeBid(lot.id, 2 + (i % 40), amount)));

    const accepted = results.filter((r) => r.status === 'ACCEPTED').length;
    const committed = db
      .all<{ amount_cents: number }>('SELECT amount_cents FROM bids WHERE lot_id = ? AND accepted = 1 ORDER BY id', lot.id)
      .map((r) => r.amount_cents);
    const row = ctx.store.getLotSync(lot.id)!;
    assertConsistent(committed, row.current_cents, accepted);
    assert.equal(row.bid_count, accepted);
    assert.equal(ctx.engine.stats().conflicts, 0);
    const top = ctx.leaderboard.top(lot.id, 1)[0]!;
    assert.equal(top.amountCents, row.current_cents, 'leaderboard agrees with the database');
    ctx.db.close();
  });

  test('bids on different lots are not blocked by a busy lot', async () => {
    const store = new MemoryLotStore({ latencyMs: 0 });
    store.put(makeLot({ id: 1 }));
    store.put(makeLot({ id: 2 }));
    const engine = new BidEngine({ store, locks: new KeyedMutex(), executor: new BoundedExecutor(32, 1000), config: noVelocity });
    // Make every read of lot 1 slow, so its bids queue up behind its lock.
    const original = store.getLot.bind(store);
    store.getLot = async (id: number) => {
      if (id === 1) await sleep(15);
      return original(id);
    };
    const finished: string[] = [];
    const busy = Array.from({ length: 10 }, (_, i) =>
      engine.placeBid(1, 50 + i, 10_000 + (i + 1) * 500).then(() => finished.push('lot1')),
    );
    const quick = engine.placeBid(2, 99, 10_000).then(() => finished.push('lot2'));
    await Promise.all([...busy, quick]);
    assert.ok(finished.indexOf('lot2') < 3, `lot 2 finished at position ${finished.indexOf('lot2')}, it should not queue behind lot 1`);
  });
});

describe('Concurrency Lab (proof that the defences matter)', () => {
  test('without protection the race loses updates; with the BidWave engine it never does', async () => {
    const report = await runRaceLab({ bidders: 30, bidsPerBidder: 5, latencyMs: 5 });
    const byMode = Object.fromEntries(report.results.map((r) => [r.mode, r]));

    assert.ok(byMode.NAIVE!.lostUpdates + byMode.NAIVE!.priceRegressions > 0, 'the naive engine should demonstrably lose updates');
    assert.equal(byMode.NAIVE!.consistent, false);

    assert.equal(byMode.VERSION_ONLY!.lostUpdates, 0, 'optimistic locking alone prevents lost updates...');
    assert.ok(byMode.VERSION_ONLY!.conflicts > 0, '...but bounces colliding bidders as conflicts');

    assert.equal(byMode.SAFE!.lostUpdates, 0);
    assert.equal(byMode.SAFE!.priceRegressions, 0);
    assert.equal(byMode.SAFE!.conflicts, 0);
    assert.equal(byMode.SAFE!.consistent, true);
  });

  test('NoLock really is unprotected (sanity check for the lab)', async () => {
    const store = new MemoryLotStore({ latencyMs: 4, checkVersion: false });
    store.put(makeLot({ id: 1, starting_cents: 1_000, current_cents: 1_000, min_increment_cents: 10 }));
    const engine = new BidEngine({ store, locks: new NoLock(), executor: new BoundedExecutor(100, 1000), config: noVelocity });
    const results = await Promise.all(Array.from({ length: 60 }, (_, i) => engine.placeBid(1, 200 + i, 1_000 + (60 - i) * 10)));
    const accepted = results.filter((r) => r.status === 'ACCEPTED').length;
    assert.ok(accepted > 1, 'stale reads let several "winning" bids through');
  });
});
