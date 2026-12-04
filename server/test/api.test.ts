import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createContext, type AppContext } from '../src/context.ts';
import { DEMO_PASSWORD } from '../src/db/seed.ts';
import type { LotRow } from '../src/domain/types.ts';
import { testConfig } from './helpers.ts';

let ctx: AppContext;
let app: FastifyInstance;

async function login(username: string, password = DEMO_PASSWORD): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  assert.equal(res.statusCode, 200, res.body);
  return res.json().token;
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

before(async () => {
  ctx = await createContext(testConfig());
  app = await buildApp(ctx, { serveWeb: false });
});

after(async () => {
  await app.close();
  ctx.db.close();
});

describe('auth', () => {
  test('register returns a token and the new user; duplicate usernames are refused', async () => {
    const payload = { username: 'newbie', displayName: 'New Bidder', password: 'correct-horse', role: 'BIDDER' };
    const res = await app.inject({ method: 'POST', url: '/api/auth/register', payload });
    assert.equal(res.statusCode, 201);
    assert.equal(res.json().user.role, 'BIDDER');
    assert.ok(res.json().token);
    const again = await app.inject({ method: 'POST', url: '/api/auth/register', payload });
    assert.equal(again.statusCode, 409);
  });

  test('nobody can self-register as an admin', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { username: 'sneaky', displayName: 'Sneaky', password: 'password123', role: 'ADMIN' },
    });
    assert.equal(res.statusCode, 400);
  });

  test('passwords are stored hashed, never in plain text', () => {
    const row = ctx.db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE username = 'ava'")!;
    assert.match(row.password_hash, /^scrypt\$/);
    assert.ok(!row.password_hash.includes(DEMO_PASSWORD));
  });

  test('wrong password is rejected with a generic message', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'ava', password: 'nope-nope' } });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().error.code, 'BAD_CREDENTIALS');
  });

  test('a tampered token is treated as signed out', async () => {
    const token = await login('ava');
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: auth(`${token.slice(0, -3)}abc`) });
    assert.equal(res.statusCode, 401);
  });
});

describe('bidding over HTTP', () => {
  const liveEnglish = () =>
    ctx.db.get<LotRow>("SELECT * FROM lots WHERE status = 'ACTIVE' AND strategy = 'ENGLISH' AND seller_id = (SELECT id FROM users WHERE username = 'civic') ORDER BY id LIMIT 1")!;

  test('anonymous visitors can read lots but not bid', async () => {
    const lot = liveEnglish();
    assert.equal((await app.inject({ method: 'GET', url: `/api/lots/${lot.id}` })).statusCode, 200);
    const res = await app.inject({ method: 'POST', url: `/api/lots/${lot.id}/bids`, payload: { amountCents: 999_999 } });
    assert.equal(res.statusCode, 401);
  });

  test('a seller account cannot bid (role enforced on the server)', async () => {
    const lot = liveEnglish();
    const token = await login('atelier');
    const res = await app.inject({ method: 'POST', url: `/api/lots/${lot.id}/bids`, headers: auth(token), payload: { amountCents: 999_999 } });
    assert.equal(res.statusCode, 403);
  });

  test('valid bid is accepted, low bid gets 409 with the new minimum', async () => {
    const lot = liveEnglish();
    const token = await login('leo');
    const ok = await app.inject({
      method: 'POST',
      url: `/api/lots/${lot.id}/bids`,
      headers: auth(token),
      payload: { amountCents: lot.current_cents + lot.min_increment_cents },
    });
    assert.equal(ok.statusCode, 200, ok.body);
    assert.equal(ok.json().status, 'ACCEPTED');

    const other = await login('noah');
    const low = await app.inject({ method: 'POST', url: `/api/lots/${lot.id}/bids`, headers: auth(other), payload: { amountCents: lot.current_cents } });
    assert.equal(low.statusCode, 409);
    assert.equal(low.json().code, 'TOO_LOW');
    assert.equal(low.json().minNextCents, lot.current_cents + 2 * lot.min_increment_cents);
  });

  test('malformed bids are rejected without leaking internals', async () => {
    const lot = liveEnglish();
    const token = await login('mira');
    for (const payload of [{ amountCents: 'lots' }, { amountCents: 10.5 }, {}]) {
      const res = await app.inject({ method: 'POST', url: `/api/lots/${lot.id}/bids`, headers: auth(token), payload });
      assert.equal(res.statusCode, 400);
      assert.ok(!/stack|sqlite|at \w+ \(/i.test(res.body), 'no stack traces or driver errors in responses');
    }
    const missing = await app.inject({ method: 'POST', url: '/api/lots/987654/bids', headers: auth(token), payload: { amountCents: 5_000 } });
    assert.equal(missing.statusCode, 404);
  });

  test('sealed lots never reveal amounts or bidder names while open', async () => {
    const sealed = ctx.db.get<LotRow>("SELECT * FROM lots WHERE strategy = 'SEALED' AND status = 'ACTIVE' LIMIT 1")!;
    const res = await app.inject({ method: 'GET', url: `/api/lots/${sealed.id}` });
    const body = res.json();
    assert.equal(body.lot.currentCents, null);
    assert.equal(body.lot.leaderName, null);
    assert.equal(body.leaderboard, null);
    assert.ok(body.recentBids.every((b: { amountCents: number | null; bidderName: string | null }) => b.amountCents === null && b.bidderName === null));
  });
});

describe('sellers and admins', () => {
  test('a seller can create an event and add a lot; another seller cannot add to it', async () => {
    const token = await login('atelier');
    const ev = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: auth(token),
      payload: { title: 'Spring Kiln Fund', cause: 'A new kiln for the shared studio', goalCents: 200_000 },
    });
    assert.equal(ev.statusCode, 201, ev.body);
    const eventId = ev.json().event.id;
    const lotPayload = {
      title: 'Glazed Tea Bowl',
      description: 'A hand-thrown tea bowl in a celadon glaze.',
      category: 'Craft',
      strategy: 'ENGLISH',
      startingCents: 3_000,
      minIncrementCents: 250,
      durationMinutes: 30,
    };
    const lot = await app.inject({ method: 'POST', url: `/api/events/${eventId}/lots`, headers: auth(token), payload: lotPayload });
    assert.equal(lot.statusCode, 201, lot.body);
    assert.equal(lot.json().lot.status, 'ACTIVE');

    const rival = await login('civic');
    const denied = await app.inject({ method: 'POST', url: `/api/events/${eventId}/lots`, headers: auth(rival), payload: lotPayload });
    assert.equal(denied.statusCode, 403);
  });

  test('Dutch lots require floor, drop and interval', async () => {
    const token = await login('atelier');
    const eventId = ctx.db.get<{ id: number }>("SELECT id FROM events WHERE owner_id = (SELECT id FROM users WHERE username='atelier') LIMIT 1")!.id;
    const res = await app.inject({
      method: 'POST',
      url: `/api/events/${eventId}/lots`,
      headers: auth(token),
      payload: { title: 'Clock lot', description: 'Falls on a clock.', category: 'Art', strategy: 'DUTCH', startingCents: 9_000, minIncrementCents: 100, durationMinutes: 10 },
    });
    assert.equal(res.statusCode, 400);
  });

  test('admin endpoints are closed to bidders and open to admins', async () => {
    const bidder = await login('ava');
    assert.equal((await app.inject({ method: 'GET', url: '/api/admin/overview', headers: auth(bidder) })).statusCode, 403);
    const admin = await login('admin');
    const overview = await app.inject({ method: 'GET', url: '/api/admin/overview', headers: auth(admin) });
    assert.equal(overview.statusCode, 200);
    assert.ok(overview.json().kpis.openFlags >= 3, 'seeded shill pattern is detected');
  });

  test('the seeded shill pattern produces seller-affinity and pair flags', async () => {
    const admin = await login('admin');
    const flags = (await app.inject({ method: 'GET', url: '/api/admin/flags', headers: auth(admin) })).json().flags as {
      kind: string;
      user: { username: string };
    }[];
    const kinds = new Set(flags.map((f) => `${f.kind}:${f.user.username}`));
    assert.ok(kinds.has('SHILL_SELLER:owl'));
    assert.ok(kinds.has('SHILL_PAIR:quill'));
    assert.ok(kinds.has('SHILL_PAIR:vesper'));
  });

  test('the concurrency lab runs from the admin API', async () => {
    const admin = await login('admin');
    const res = await app.inject({ method: 'POST', url: '/api/admin/lab', headers: auth(admin), payload: { bidders: 10, bidsPerBidder: 3, latencyMs: 3 } });
    assert.equal(res.statusCode, 200);
    const safe = res.json().results.find((r: { mode: string }) => r.mode === 'SAFE');
    assert.equal(safe.consistent, true);
  });

  test('public stats endpoint powers the landing page', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/stats/live' });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.ok(body.liveLots > 0);
    assert.ok(Array.isArray(body.featured) && body.featured.length > 0);
    assert.ok(body.events.length >= 3);
  });

  test('practice-floor play money is never counted as money raised for causes', async () => {
    // Close a practice-floor lot with a (bot) winner, so the practice event has raised something.
    const floor = ctx.db.get<{ id: number }>("SELECT id FROM events WHERE title = 'BidWave Live Floor'")!;
    ctx.db.run(
      "UPDATE lots SET status = 'CLOSED', winner_id = (SELECT id FROM users WHERE username = 'bot-coral'), final_cents = 777700 WHERE id = (SELECT id FROM lots WHERE event_id = ? LIMIT 1)",
      floor.id,
    );
    const body = (await app.inject({ method: 'GET', url: '/api/stats/live' })).json() as {
      raisedCents: number;
      events: { practice: boolean; raisedCents: number }[];
    };
    const practice = body.events.filter((e) => e.practice);
    assert.equal(practice.length, 1, 'exactly one practice event');
    assert.ok(practice[0]!.raisedCents >= 777_700, 'the practice event still shows its own play-money total');
    const causes = body.events.filter((e) => !e.practice).reduce((sum, e) => sum + e.raisedCents, 0);
    assert.equal(body.raisedCents, causes, 'the headline "raised for causes" excludes the practice floor');
  });
});
