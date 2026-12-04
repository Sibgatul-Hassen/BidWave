import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createContext, type AppContext } from '../src/context.ts';
import { DEMO_PASSWORD } from '../src/db/seed.ts';
import type { LotRow } from '../src/domain/types.ts';
import { testConfig } from './helpers.ts';

const PHONE = '203.0.113.9'; // an address that is never this computer

/** What a live room demo depends on. */
describe('a room full of phones', () => {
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

  const signIn = (username: string, opts: { password?: string; from?: string; forwarded?: string } = {}) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: opts.from ?? '127.0.0.1',
      headers: opts.forwarded ? { 'x-forwarded-for': opts.forwarded } : {},
      payload: { username, password: opts.password ?? DEMO_PASSWORD },
    });
  const call = async (username: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => {
    const token = (await signIn(username)).json().token as string;
    return app.inject({ method, url: `/api${url}`, headers: { authorization: `Bearer ${token}` }, payload });
  };
  const newLot = async (title = 'Plain wooden bowl') => {
    const event = ctx.db.get<{ id: number }>("SELECT id FROM events WHERE owner_id = (SELECT id FROM users WHERE username = 'atelier')")!;
    const body = { title, description: 'Turned by hand from one piece.', category: 'Craft', strategy: 'ENGLISH', startingCents: 1_000, minIncrementCents: 100, durationMinutes: 30 };
    const res = await call('atelier', 'POST', `/events/${event.id}/lots`, body);
    assert.equal(res.statusCode, 201, res.body);
    return res.json().lot.id as number;
  };

  test('T1: the public demo admin password does not work from a phone', async () => {
    assert.equal((await signIn('admin')).statusCode, 200, 'works on this computer');
    assert.equal((await signIn('admin', { from: PHONE })).statusCode, 403);
    assert.equal((await signIn('admin', { from: PHONE, forwarded: '127.0.0.1' })).statusCode, 403, 'a phone cannot fake a local address');
    assert.equal((await signIn('admin', { forwarded: PHONE })).statusCode, 403, 'nor get in through a tunnel running here');
    assert.equal((await signIn('ava', { from: PHONE })).statusCode, 200, 'demo bidders still work from phones');
    const meta = (ip: string) => app.inject({ method: 'GET', url: '/api/meta', remoteAddress: ip }).then((r) => r.json());
    assert.equal((await meta('127.0.0.1')).demoAdmin, true);
    assert.deepEqual([(await meta(PHONE)).demoAdmin, (await meta(PHONE)).lanHost], [false, null], 'phones learn nothing about this computer');
  });

  test('T1: ADMIN_PASSWORD replaces the demo password and works anywhere', async () => {
    const own = await createContext(testConfig({ adminPassword: 'a-private-password' }));
    const ownApp = await buildApp(own, { serveWeb: false });
    const attempt = (password: string) => ownApp.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: PHONE, payload: { username: 'admin', password } });
    assert.equal((await attempt('a-private-password')).statusCode, 200);
    assert.equal((await attempt(DEMO_PASSWORD)).statusCode, 401);
    await ownApp.close();
    own.db.close();
  });

  test('T2: demo bots leave a showcase lot to the room', async () => {
    const res = await call('admin', 'POST', '/admin/showcase', { durationSeconds: 90 });
    assert.equal(res.statusCode, 201, res.body);
    const { id, eventId, showcase } = res.json().lot;
    assert.equal(showcase, true);
    for (let i = 0; i < 150; i++) await ctx.demo.botBid();
    assert.equal(ctx.store.getLotSync(id)!.bid_count, 0, 'no bot may bid against the room');
    const others = ctx.db.get<{ n: number }>('SELECT SUM(bid_count) AS n FROM lots WHERE event_id = ? AND id <> ?', eventId, id)!;
    assert.ok(others.n > 0, 'ordinary practice lots keep moving');
  });

  test('T5: a seller can edit and withdraw a lot, but only their own and only before the first bid', async () => {
    const edit = { title: 'Carved walnut bowl', description: 'Turned by hand from one piece of walnut.', category: 'Art' };
    const id = await newLot();
    assert.equal((await call('civic', 'PUT', `/lots/${id}`, edit)).statusCode, 403, "another seller's lot");
    assert.equal((await call('ava', 'POST', `/lots/${id}/withdraw`)).statusCode, 403, 'bidders');
    const edited = await call('atelier', 'PUT', `/lots/${id}`, { ...edit, startingCents: 1 });
    assert.equal(edited.json().lot.title, edit.title);
    assert.equal(edited.json().lot.startingCents, 1_000, 'prices cannot be edited');

    assert.equal((await call('leo', 'POST', `/lots/${id}/bids`, { amountCents: 1_000 })).statusCode, 200);
    assert.equal((await call('atelier', 'PUT', `/lots/${id}`, edit)).statusCode, 409);
    assert.equal((await call('atelier', 'POST', `/lots/${id}/withdraw`)).statusCode, 409);
    const byAdmin = await call('admin', 'POST', `/lots/${id}/withdraw`);
    assert.deepEqual([byAdmin.json().lot.withdrawn, byAdmin.json().lot.winnerId], [true, null], 'an admin can always take a lot down');

    const other = await newLot();
    assert.equal((await call('atelier', 'POST', `/lots/${other}/withdraw`)).json().lot.status, 'CLOSED');
    assert.equal((await call('leo', 'POST', `/lots/${other}/bids`, { amountCents: 1_000 })).statusCode, 409, 'no bids after that');
  });

  test('T5: withdrawing can never race a bid', async () => {
    const id = await newLot('Contested bowl');
    const leo = ctx.db.get<{ id: number }>("SELECT id FROM users WHERE username = 'leo'")!.id;
    const [bid, withdrawal] = await Promise.all([ctx.engine.placeBid(id, leo, 1_000), ctx.engine.withdraw(id, false)]);
    const bidWon = bid.status === 'ACCEPTED';
    assert.equal(withdrawal === 'HAS_BIDS', bidWon, 'exactly one of the two happens');
    assert.equal(ctx.store.getLotSync(id)!.status, bidWon ? 'ACTIVE' : 'CLOSED');
  });

  test('T6: an admin can replace a display name everywhere, and it is logged', async () => {
    const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: { username: 'joker', displayName: 'Something Rude', password: 'long-enough', role: 'BIDDER' } });
    const { token, user } = reg.json();
    const lot = ctx.db.get<LotRow>("SELECT * FROM lots WHERE id = ?", await newLot('Named bowl'))!;
    await app.inject({ method: 'POST', url: `/api/lots/${lot.id}/bids`, headers: { authorization: `Bearer ${token}` }, payload: { amountCents: 1_000 } });
    const page = () => app.inject({ method: 'GET', url: `/api/lots/${lot.id}` }).then((r) => r.body);
    assert.match(await page(), /Something Rude/);

    assert.equal((await call('ava', 'POST', `/admin/people/${user.id}/hide-name`)).statusCode, 403);
    assert.equal((await call('admin', 'POST', `/admin/people/${user.id}/hide-name`)).statusCode, 200);
    const everywhere = [await page(), (await app.inject({ method: 'GET', url: '/api/stats/live' })).body, (await app.inject({ method: 'GET', url: '/api/leaderboard' })).body].join();
    assert.doesNotMatch(everywhere, /Something Rude/);
    assert.match(await page(), new RegExp(`Guest ${user.id}`));
    const log = (await call('admin', 'GET', '/admin/audit')).body;
    assert.match(log, /NAME_HIDDEN/);
    assert.doesNotMatch(log, /Something Rude/);
  });
});
