import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { LoginThrottle } from '../src/auth/LoginThrottle.ts';
import { createContext, type AppContext } from '../src/context.ts';
import { DEMO_PASSWORD } from '../src/db/seed.ts';
import { testConfig } from './helpers.ts';

const opts = { maxFailures: 5, maxInFlight: 10, windowMs: 60_000, lockMs: 30_000, maxEntries: 10_000 };

describe('LoginThrottle (unit)', () => {
  test('five wrong passwords lock the account; the lock expires', () => {
    let now = 1_000;
    const t = new LoginThrottle(opts, () => now);
    for (let i = 0; i < 5; i++) {
      assert.equal(t.reserve(1).allowed, true);
      t.settle(1, false);
    }
    const locked = t.reserve(1);
    assert.equal(locked.allowed, false);
    assert.equal(!locked.allowed && locked.locked, true);
    now += 30_001;
    assert.equal(t.reserve(1).allowed, true, 'the lock lifts after lockMs');
  });

  test('parallel failures all count: no stale-snapshot overwrites (CP-02)', () => {
    const t = new LoginThrottle(opts, () => 1_000);
    // Five guesses reserved at once (all in flight), then all fail.
    for (let i = 0; i < 5; i++) assert.equal(t.reserve(1).allowed, true);
    for (let i = 0; i < 5; i++) t.settle(1, false);
    assert.equal(t.reserve(1).allowed, false, 'five concurrent failures must reach the lock threshold');
  });

  test('parallel password checks are capped per account', () => {
    const t = new LoginThrottle(opts, () => 1_000);
    const results = Array.from({ length: 25 }, () => t.reserve(7));
    assert.equal(results.filter((r) => r.allowed).length, 10);
    assert.ok(results.filter((r) => !r.allowed).every((r) => !r.allowed && !r.locked), 'hitting the cap is a soft "busy", not a lock');
  });

  test('correct logins never count as failures, and clean entries are dropped', () => {
    const t = new LoginThrottle(opts, () => 1_000);
    for (let i = 0; i < 4; i++) {
      t.reserve(3);
      t.settle(3, false);
    }
    t.reserve(3);
    t.settle(3, true);
    assert.equal(t.size, 0, 'a success clears the record');
    for (let i = 0; i < 12; i++) {
      t.reserve(3);
      t.settle(3, true);
    }
    assert.equal(t.size, 0);
  });

  test('state never exceeds the hard cap, however many accounts fail (CP-04)', () => {
    const t = new LoginThrottle({ ...opts, maxEntries: 100 }, () => 1_000);
    for (let id = 1; id <= 5_000; id++) {
      assert.equal(t.reserve(id).allowed, true);
      t.settle(id, false);
      assert.ok(t.size <= 100, `size ${t.size} exceeded the cap at account ${id}`);
    }
    assert.equal(t.size, 100);
  });

  test('flooding the table cannot lift a lock (locked entries are never evicted)', () => {
    let now = 1_000;
    const t = new LoginThrottle({ ...opts, maxEntries: 50 }, () => now);
    for (let i = 0; i < 5; i++) {
      t.reserve(999);
      t.settle(999, false);
    }
    for (let id = 1; id <= 2_000; id++) {
      t.reserve(id);
      t.settle(id, false);
    }
    now += 10_000; // still inside the 30 s lock
    const victim = t.reserve(999);
    assert.equal(victim.allowed, false);
    assert.equal(!victim.allowed && victim.locked, true);
  });

  test('when every slot is locked, new accounts get a soft busy instead of growing memory', () => {
    const t = new LoginThrottle({ ...opts, maxEntries: 3 }, () => 1_000);
    for (const id of [1, 2, 3]) {
      for (let i = 0; i < 5; i++) {
        t.reserve(id);
        t.settle(id, false);
      }
    }
    const r = t.reserve(4);
    assert.equal(r.allowed, false);
    assert.equal(!r.allowed && r.locked, false);
    assert.equal(t.size, 3);
  });

  test('sweep removes idle, expired entries (CP-01)', () => {
    let now = 1_000;
    const t = new LoginThrottle(opts, () => now);
    for (let id = 1; id <= 50; id++) {
      t.reserve(id);
      t.settle(id, false);
    }
    assert.equal(t.size, 50);
    now += 60_001;
    t.sweep();
    assert.equal(t.size, 0);
  });
});

describe('auth endpoints under concurrency', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  before(async () => {
    ctx = await createContext(testConfig());
    app = await buildApp(ctx, { serveWeb: false });
  });
  after(async () => {
    await app.close();
    ctx.db.close();
  });

  const login = (username: string, password: string) => app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });

  test('a burst of wrong passwords cannot slip past the throttle (CP-02)', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'burst', displayName: 'Burst', password: 'the-right-one', role: 'BIDDER' },
    });
    assert.equal(reg.statusCode, 201);
    const results = await Promise.all(Array.from({ length: 25 }, () => login('burst', 'wrong-guess')));
    const checked = results.filter((r) => r.statusCode === 401).length;
    assert.ok(checked <= 10, `at most 10 guesses may be checked in parallel, got ${checked}`);
    assert.equal(results.filter((r) => r.statusCode === 429).length, 25 - checked);
    const after = await login('burst', 'the-right-one');
    assert.equal(after.statusCode, 429, 'the account is now locked, even for the right password');
  });

  test('a room signing in to one shared demo account at once is not locked out', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => login('noah', DEMO_PASSWORD)));
    assert.deepEqual(new Set(results.map((r) => r.statusCode)), new Set([200]));
  });

  test('unknown usernames never create throttle entries (CP-01)', async () => {
    const before = ctx.loginThrottle.size;
    await Promise.all(Array.from({ length: 40 }, (_, i) => login(`ghost-${i}-${Math.random()}`, 'whatever')));
    assert.equal(ctx.loginThrottle.size, before);
  });

  test('unknown usernames take as long as wrong passwords (no enumeration by timing)', async () => {
    const time = async (fn: () => Promise<unknown>) => {
      const t0 = performance.now();
      await fn();
      return performance.now() - t0;
    };
    await login('nobody-warmup', 'x');
    const real: number[] = [];
    const ghost: number[] = [];
    for (let i = 0; i < 3; i++) {
      real.push(await time(() => login('mira', `wrong-${i}`)));
      ghost.push(await time(() => login(`nobody-${i}`, 'x')));
    }
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[1]!;
    assert.ok(median(ghost) > median(real) * 0.4, `unknown ${median(ghost).toFixed(1)} ms vs real ${median(real).toFixed(1)} ms`);
  });

  test('simultaneous registration of one username: one 201, one 409, never a 500 (CP-03)', async () => {
    const payload = { username: 'twin', displayName: 'Twin', password: 'same-name-race', role: 'BIDDER' };
    const results = await Promise.all([1, 2, 3].map(() => app.inject({ method: 'POST', url: '/api/auth/register', payload })));
    const codes = results.map((r) => r.statusCode).sort();
    assert.deepEqual(codes, [201, 409, 409]);
    assert.ok(results.every((r) => r.statusCode !== 409 || r.json().error.code === 'USERNAME_TAKEN'));
  });
});
