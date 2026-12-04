import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.ts';
import { createContext, type AppContext } from '../src/context.ts';
import { Database } from '../src/db/database.ts';
import { DEMO_PASSWORD, LIVE_FLOOR_TITLE } from '../src/db/seed.ts';
import { testConfig } from './helpers.ts';

interface Stats {
  raisedCents: number;
  events: { id: number; title: string; practice: boolean; raisedCents: number }[];
}

describe('practice floor and demo bots', () => {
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
  const stats = async () => (await app.inject({ method: 'GET', url: '/api/stats/live' })).json() as Stats;

  test('demo bots only ever bid on the practice floor, never on a real event', async () => {
    const botBids = (where: string) =>
      ctx.db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM bids b
           JOIN users u ON u.id = b.bidder_id AND u.is_demo = 2
           JOIN lots l ON l.id = b.lot_id JOIN events e ON e.id = l.event_id
          WHERE e.title ${where} ?`,
        LIVE_FLOOR_TITLE,
      )!.n;
    const practiceBefore = botBids('=');
    for (let i = 0; i < 150; i++) await ctx.demo.botBid();
    assert.equal(botBids('<>'), 0, 'bots must never compete with people for real lots');
    assert.ok(botBids('=') > practiceBefore, 'bots still keep the practice floor moving');
  });

  test('lots already won by bots in real events do not count as money raised', async () => {
    const lot = ctx.db.get<{ id: number; event_id: number }>(
      "SELECT l.id, l.event_id FROM lots l JOIN events e ON e.id = l.event_id WHERE e.title = 'Lanterns for Learning' AND l.status = 'ACTIVE' LIMIT 1",
    )!;
    const before = await stats();
    ctx.db.run(
      "UPDATE lots SET status = 'CLOSED', final_cents = 500000, winner_id = (SELECT id FROM users WHERE username = 'bot-reef') WHERE id = ?",
      lot.id,
    );
    const now = await stats();
    assert.equal(now.raisedCents, before.raisedCents);
    const raised = (s: Stats) => s.events.find((e) => e.id === lot.event_id)!.raisedCents;
    assert.equal(raised(now), raised(before), "the event's own progress bar excludes bot money too");
  });

  test('a real event that happens to use the practice title still counts (CP-06)', async () => {
    const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'atelier', password: DEMO_PASSWORD } });
    const created = await app.inject({
      method: 'POST',
      url: '/api/events',
      headers: { authorization: `Bearer ${login.json().token}` },
      // `practice` is not part of the API: a seller must not be able to set it.
      payload: { title: LIVE_FLOOR_TITLE, cause: 'A real cause', goalCents: 100_000, practice: true },
    });
    assert.equal(created.statusCode, 201, created.body);
    assert.equal(created.json().event.practice, false);
    assert.equal((await stats()).events.filter((e) => e.practice).length, 1, 'still exactly one practice event');
  });
});

test('a database from an earlier version is upgraded in place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'bidwave-test-'));
  const dbPath = join(dir, 'old.db');
  try {
    const first = await createContext(testConfig({ dbPath }));
    first.db.raw.exec('DROP INDEX IF EXISTS idx_events_practice');
    const has = first.db.all<{ name: string }>('PRAGMA table_info(events)').some((c) => c.name === 'is_practice');
    if (has) first.db.raw.exec('ALTER TABLE events DROP COLUMN is_practice');
    first.db.raw.exec('ALTER TABLE lots DROP COLUMN is_showcase; ALTER TABLE lots DROP COLUMN withdrawn');
    first.db.close();

    const reopened = new Database(dbPath);
    const marked = reopened.all<{ title: string }>('SELECT title FROM events WHERE is_practice = 1');
    const lotColumns = reopened.all<{ name: string }>('PRAGMA table_info(lots)').map((c) => c.name);
    reopened.close();
    assert.ok(lotColumns.includes('is_showcase') && lotColumns.includes('withdrawn'));
    assert.deepEqual(marked.map((e) => e.title), [LIVE_FLOOR_TITLE]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
