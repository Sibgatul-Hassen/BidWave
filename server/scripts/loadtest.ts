/**
 * Load test: boots a throwaway BidWave server (in-memory database), registers
 * virtual bidders, and fires real HTTP bids at a single lot from many
 * concurrent clients. It then reports throughput and latency percentiles and
 * checks the same invariants as the unit tests.
 *
 *   npm run loadtest                         (defaults: 100 bidders x 10 bids)
 *   npm run loadtest -- --bidders 200 --bids 20
 */
import { parseArgs } from 'node:util';
import { buildApp } from '../src/app.ts';
import { defaultEngineConfig } from '../src/config.ts';
import { createContext } from '../src/context.ts';

const { values } = parseArgs({
  options: { bidders: { type: 'string', default: '100' }, bids: { type: 'string', default: '10' } },
});
const BIDDERS = Math.max(2, Number(values.bidders));
const BIDS_EACH = Math.max(1, Number(values.bids));

const ctx = await createContext(
  {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    jwtSecret: 'loadtest-secret-loadtest-secret-loadtest-secret',
    tokenTtlSeconds: 3600,
    demoMode: false,
    currency: 'USD',
    engine: { ...defaultEngineConfig, velocityMaxAttempts: Number.MAX_SAFE_INTEGER },
  },
  { seed: false },
);
const app = await buildApp(ctx, { serveWeb: false });
await app.listen({ port: 0, host: '127.0.0.1' });
const address = app.server.address();
const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api`;

async function post(path: string, body: unknown, token?: string) {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
}

console.log(`\nRegistering 1 seller and ${BIDDERS} bidders...`);
const seller = await post('/auth/register', { username: 'loadseller', displayName: 'Load Seller', password: 'load-test-pass', role: 'SELLER' });
const eventRes = await post('/events', { title: 'Load test', cause: 'Throughput', goalCents: 1_000_000 }, seller.json.token);
const lotRes = await post(
  `/events/${eventRes.json.event.id}/lots`,
  { title: 'Contended lot', description: 'Everyone bids here at once.', category: 'Art', strategy: 'ENGLISH', startingCents: 1_000, minIncrementCents: 50, durationMinutes: 60 },
  seller.json.token,
);
if (lotRes.status !== 201) throw new Error(`Could not create the test lot: ${JSON.stringify(lotRes.json)}`);
const lotId: number = lotRes.json.lot.id;
const tokens: string[] = [];
for (let i = 0; i < BIDDERS; i += 25) {
  const batch = await Promise.all(
    Array.from({ length: Math.min(25, BIDDERS - i) }, (_, k) =>
      post('/auth/register', { username: `vb${i + k}`, displayName: `Virtual ${i + k}`, password: 'load-test-pass', role: 'BIDDER' }),
    ),
  );
  tokens.push(...batch.map((b) => b.json.token as string));
}

const total = BIDDERS * BIDS_EACH;
const amounts = Array.from({ length: total }, (_, i) => 1_000 + (i + 1) * 50).sort(() => Math.random() - 0.5);
const latencies: number[] = [];
const outcome = { accepted: 0, rejected: 0, overloaded: 0, errors: 0 };

console.log(`Firing ${total} bids from ${BIDDERS} concurrent virtual bidders at lot #${lotId}...`);
const started = performance.now();
await Promise.all(
  tokens.map(async (token, b) => {
    for (let k = 0; k < BIDS_EACH; k++) {
      const t0 = performance.now();
      try {
        const res = await post(`/lots/${lotId}/bids`, { amountCents: amounts[b * BIDS_EACH + k] }, token);
        if (res.status === 200) outcome.accepted++;
        else if (res.status === 409) outcome.rejected++;
        else if (res.status === 503) outcome.overloaded++;
        else outcome.errors++;
      } catch {
        outcome.errors++;
      }
      latencies.push(performance.now() - t0);
    }
  }),
);
const elapsed = (performance.now() - started) / 1000;

const committed = ctx.db
  .all<{ amount_cents: number }>('SELECT amount_cents FROM bids WHERE lot_id = ? AND accepted = 1 ORDER BY id', lotId)
  .map((r) => r.amount_cents);
const lot = ctx.store.getLotSync(lotId)!;
let increasing = true;
for (let i = 1; i < committed.length; i++) if (committed[i]! <= committed[i - 1]!) increasing = false;
const consistent = increasing && lot.current_cents === Math.max(...committed) && committed.length === outcome.accepted;

latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor((p / 100) * latencies.length))]!.toFixed(1);

console.log(`
  Requests        ${total} in ${elapsed.toFixed(2)} s  ->  ${Math.round(total / elapsed)} bids/s
  Latency         p50 ${pct(50)} ms   p95 ${pct(95)} ms   p99 ${pct(99)} ms
  Accepted        ${outcome.accepted}
  Rejected (409)  ${outcome.rejected}   (lower than the price at the moment they arrived: expected)
  Overloaded      ${outcome.overloaded}
  Errors          ${outcome.errors}
  Version clashes ${ctx.engine.stats().conflicts}
  Final price     ${lot.current_cents} cents (highest accepted ${Math.max(...committed)})
  Consistency     ${consistent ? 'PASS: strictly increasing, no lost updates, every accepted bid stored once' : 'FAIL'}
`);

await app.close();
ctx.db.close();
process.exit(consistent && outcome.errors === 0 ? 0 : 1);
