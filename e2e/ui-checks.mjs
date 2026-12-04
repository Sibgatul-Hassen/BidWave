/**
 * Repeatable UI quality gate: `npm run check:ui`.
 *
 * It starts its own BidWave server (in-memory database, random port, serving the
 * built web app) and drives a real browser through:
 *   1. measured WCAG contrast for every text token on every surface it sits on;
 *   2. the WAI-ARIA keyboard model on every radio group and tab list;
 *   3. an axe-core audit (WCAG 2.1 A/AA + best practice) on every page and role,
 *      plus the About and Help dialogs;
 *   4. no console errors, and no horizontal overflow on a 390 px phone.
 * It exits non-zero if anything fails, so it can gate a commit or a CI job.
 *
 * Uses an installed browser through playwright-core (no browser download):
 * Edge on Windows, Chrome elsewhere. Override with UI_CHECK_BROWSER=chrome|msedge|chromium.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { buildApp } from '../server/src/app.ts';
import { defaultEngineConfig, WEB_DIST } from '../server/src/config.ts';
import { createContext } from '../server/src/context.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const AXE = require.resolve('axe-core/axe.min.js');
const results = [];
const check = (group, name, ok, detail = '') => results.push({ group, name, ok: !!ok, detail });

if (!existsSync(WEB_DIST)) {
  console.error('web/dist is missing. Run "npm run build" first (or use "npm run check:ui", which builds).');
  process.exit(2);
}

// ---------------------------------------------------------------- 1. contrast
{
  const css = readFileSync(resolve(root, 'web/src/styles/global.css'), 'utf8');
  const token = (name) => {
    const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
    if (!m) throw new Error(`token --${name} not found in global.css`);
    return m[1];
  };
  const placeholder = css.match(/::placeholder\s*{[^}]*color:\s*(#[0-9a-fA-F]{6})/)?.[1];
  const rgb = (h) => h.replace('#', '').match(/../g).map((x) => parseInt(x, 16));
  const over = (fg, a, bg) => fg.map((c, i) => Math.round(c * a + bg[i] * (1 - a)));
  const lum = ([r, g, b]) => {
    const f = (c) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const bg = rgb(token('bg'));
  const surfaces = {
    bg,
    'bg-2': rgb(token('bg-2')),
    surface: rgb(token('surface')),
    'surface-2': rgb(token('surface-2')),
    'panel (lightest)': over([22, 35, 58], 0.78, bg), // .panel gradient top
    'input field': over([4, 8, 16], 0.45, rgb('#16233a')),
  };
  const texts = ['text', 'text-2', 'text-3', 'flare', 'mint', 'gold', 'sky', 'danger'].map((t) => [t, rgb(token(t))]);
  if (placeholder) texts.push(['placeholder', rgb(placeholder)]);
  let pairs = 0;
  for (const [tn, t] of texts) {
    for (const [sn, s] of Object.entries(surfaces)) {
      pairs++;
      const r = ratio(t, s);
      if (r < 4.5) check('contrast', `${tn} on ${sn}`, false, `${r.toFixed(2)}:1 < 4.5:1`);
    }
  }
  for (const [name, fg, b] of [
    ['button label on flare (light end)', token('flare-ink'), '#ff8a52'],
    ['button label on flare (dark end)', token('flare-ink'), '#ff5a36'],
    ['mint button label', '#04140f', '#4fe0bb'],
  ]) {
    pairs++;
    const r = ratio(rgb(fg), rgb(b));
    if (r < 4.5) check('contrast', name, false, `${r.toFixed(2)}:1`);
  }
  if (!results.some((r) => r.group === 'contrast')) check('contrast', `all ${pairs} text/surface pairs ≥ 4.5:1`, true);
}

// ---------------------------------------------------------------- server
const ctx = await createContext({
  port: 0,
  host: '127.0.0.1',
  dbPath: ':memory:',
  jwtSecret: randomBytes(32).toString('hex'),
  tokenTtlSeconds: 3600,
  demoMode: false,
  currency: 'USD',
  engine: { ...defaultEngineConfig },
});
const app = await buildApp(ctx, { serveWeb: true });
await app.listen({ port: 0, host: '127.0.0.1' });
ctx.hub.startHeartbeat();
ctx.auctionClock.start(500);
const address = app.server.address();
const BASE = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
const lots = (await (await fetch(`${BASE}/api/lots?status=live`)).json()).lots;
const english = lots.find((l) => l.strategy === 'ENGLISH');
const sealed = lots.find((l) => l.strategy === 'SEALED');

const channel = process.env.UI_CHECK_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome');
let browser;
try {
  browser = await chromium.launch({ channel: channel === 'chromium' ? undefined : channel, headless: true, args: ['--disable-3d-apis'] });
} catch (error) {
  console.error(`Could not start the "${channel}" browser. Install it, or set UI_CHECK_BROWSER=chrome|msedge|chromium.\n${error.message}`);
  await app.close();
  process.exit(2);
}

const consoleErrors = [];
async function newPage(opts = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', bypassCSP: true, ...opts });
  const page = await context.newPage();
  page.on('pageerror', (e) => consoleErrors.push(`${page.url()}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(`${page.url()}: ${m.text()}`));
  return page;
}
async function signIn(page, demoLabel, landing) {
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: new RegExp(demoLabel) }).click();
  await page.waitForURL(landing, { timeout: 15_000 });
  await page.waitForTimeout(400);
}

// ---------------------------------------------------------------- 2. keyboard
async function exercise(page, name, groupSel, attr) {
  const state = () =>
    page.evaluate(
      ([g, a]) => {
        const items = [...document.querySelector(g).querySelectorAll('[role="radio"],[role="tab"]')];
        return {
          selected: items.findIndex((el) => el.getAttribute(a) === 'true'),
          focused: items.indexOf(document.activeElement),
          stops: items.filter((el) => el.tabIndex === 0).length,
          count: items.length,
        };
      },
      [groupSel, attr],
    );
  let s = await state();
  await page.locator(`${groupSel} [role="radio"], ${groupSel} [role="tab"]`).nth(Math.max(0, s.selected)).focus();
  check('keyboard', `${name}: one Tab stop`, s.stops === 1, `${s.stops} of ${s.count}`);
  const press = async (key) => {
    await page.keyboard.press(key);
    await page.waitForTimeout(120);
    return state();
  };
  const start = s.selected;
  s = await press('ArrowRight');
  check('keyboard', `${name}: → moves focus and selection`, s.selected === (start + 1) % s.count && s.focused === s.selected);
  s = await press('End');
  check('keyboard', `${name}: End → last`, s.selected === s.count - 1 && s.focused === s.count - 1);
  s = await press('ArrowRight');
  check('keyboard', `${name}: → wraps to first`, s.selected === 0 && s.focused === 0);
  s = await press('ArrowLeft');
  check('keyboard', `${name}: ← wraps to last`, s.selected === s.count - 1 && s.focused === s.count - 1);
  s = await press('Home');
  check('keyboard', `${name}: Home → first`, s.selected === 0 && s.focused === 0 && s.stops === 1);
}

{
  const page = await newPage();
  await page.goto(`${BASE}/register`);
  await exercise(page, 'Register account type', '[role="radiogroup"][aria-label="Account type"]', 'aria-checked');
  await page.goto(`${BASE}/auctions`);
  await page.waitForSelector('#lot-results');
  await exercise(page, 'Auction status tabs', '[role="tablist"][aria-label="Filter by status"]', 'aria-selected');
  const panel = await page.evaluate(() => ({
    labelledby: document.getElementById('lot-results')?.getAttribute('aria-labelledby'),
    selected: document.querySelector('[aria-label="Filter by status"] [aria-selected="true"]')?.id,
  }));
  check('keyboard', 'Auction tabpanel labelled by the selected tab', panel.labelledby && panel.labelledby === panel.selected);
  await page.goto(`${BASE}/`);
  await page.getByRole('button', { name: /Help: open the user manual/ }).click();
  await page.waitForSelector('[role="dialog"] [role="tablist"]');
  await exercise(page, 'Help manual tabs', '[role="dialog"] [role="tablist"]', 'aria-selected');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await exercise(page, 'Quote dots', '.quotes-dots', 'aria-selected');
  await page.context().close();

  const seller = await newPage();
  await signIn(seller, 'Atelier', /\/seller/);
  await seller.getByRole('button', { name: /Add lot/ }).first().click();
  await seller.waitForSelector('[role="radiogroup"][aria-label="Auction format"]');
  await exercise(seller, 'Seller auction format', '[role="radiogroup"][aria-label="Auction format"]', 'aria-checked');
  await seller.keyboard.press('ArrowRight'); // English → Dutch
  await seller.waitForTimeout(250);
  check('keyboard', 'Choosing Dutch by keyboard reveals the Dutch fields', (await seller.locator('text=Seconds between drops').count()) === 1);
  await seller.context().close();
}

// ---------------------------------------------------------------- 3. axe
const axeFindings = new Map();
async function audit(page, where, context = 'document') {
  await page.addScriptTag({ path: AXE });
  const violations = await page.evaluate(async (sel) => {
    const target = sel === 'document' ? document : document.querySelector(sel);
    const r = await window.axe.run(target, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(' ') }));
  }, context);
  for (const v of violations) {
    const key = `${v.impact} ${v.id}`;
    const entry = axeFindings.get(key) ?? { where: new Set(), nodes: 0, sample: v.sample };
    entry.where.add(where);
    entry.nodes += v.nodes;
    axeFindings.set(key, entry);
  }
}
{
  const plan = [
    { as: null, paths: ['/', '/auctions', `/lots/${english.id}`, `/lots/${sealed.id}`, '/events/1', '/audience', '/login', '/register', '/no-such-page'] },
    { as: ['Ava', /\/auctions/], paths: ['/account', `/lots/${english.id}`] },
    { as: ['Atelier', /\/seller/], paths: ['/seller'] },
    { as: ['Admin', /\/admin/], paths: ['/admin'] },
  ];
  for (const group of plan) {
    const page = await newPage();
    if (group.as) await signIn(page, ...group.as);
    for (const path of group.paths) {
      await page.goto(BASE + path);
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(600);
      await audit(page, `${group.as?.[0] ?? 'guest'} ${path}`);
    }
    if (!group.as) {
      await page.goto(`${BASE}/`);
      for (const [name, button] of [
        ['About dialog', /^About$/],
        ['Help dialog', /Help: open the user manual/],
      ]) {
        await page.getByRole('button', { name: button }).click();
        await page.waitForSelector('[role="dialog"]');
        await page.waitForTimeout(500);
        await audit(page, name, '[role="dialog"]');
        await page.keyboard.press('Escape');
        await page.waitForTimeout(400);
      }
    }
    await page.context().close();
  }
  if (axeFindings.size === 0) check('axe', 'no WCAG 2.1 A/AA or best-practice violations (13 pages and 2 dialogs)', true);
  for (const [key, e] of axeFindings) check('axe', key, false, `${e.nodes} node(s) on ${[...e.where].join(', ')}; e.g. ${e.sample}`);
}

// ---------------------------------------------------------------- 4. phone layout and console
{
  const page = await newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const path of ['/', '/auctions', `/lots/${english.id}`, '/audience', '/login']) {
    await page.goto(BASE + path);
    await page.waitForTimeout(700);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('phone', `390 px: no horizontal overflow on ${path}`, overflow <= 0, `${overflow}px`);
  }
  await page.context().close();
}

// ---------------------------------------------------------------- 5. catching up after a dropped connection
{
  const lot = ctx.db.get("SELECT * FROM lots WHERE status = 'ACTIVE' AND strategy = 'ENGLISH' ORDER BY ends_at DESC LIMIT 1");
  const other = ctx.db.get("SELECT id FROM lots WHERE status = 'ACTIVE' AND strategy = 'ENGLISH' AND id <> ? LIMIT 1", lot.id);
  const bidder = ctx.db.get("SELECT id FROM users WHERE username IN ('noah', 'mira') AND id IS NOT ? LIMIT 1", lot.current_bidder_id);
  const amount = Math.ceil(lot.current_cents / 100) * 100 + 7_700;
  const price = `$${(amount / 100).toLocaleString('en-US')}`;
  const views = [
    ['lot page', `/lots/${lot.id}`, '.price-xl', price],
    ['lobby', '/auctions', `.lot-grid a[href="/lots/${lot.id}"]`, price],
    ['event page', `/events/${lot.event_id}`, `.lot-grid a[href="/lots/${lot.id}"]`, price],
    ['audience screen', `/audience/${lot.event_id}?lot=${lot.id}`, '.audience-price', price],
    ['top bidders card', '/auctions', '.top-bidders-list', '$10,000'],
  ];
  const pages = [];
  for (const [, path, selector] of views) {
    const page = await newPage();
    await page.goto(BASE + path);
    await page.waitForSelector(selector);
    pages.push(page);
  }
  await pages[0].waitForTimeout(1000);
  ctx.hub.stop(); // every screen loses its connection...
  const bid = await ctx.engine.placeBid(lot.id, bidder.id, amount); // ...and misses this bid...
  ctx.db.run("UPDATE lots SET status = 'CLOSED', final_cents = 1000000, winner_id = (SELECT id FROM users WHERE username = 'leo') WHERE id = ?", other.id); // ...and this sale
  check('reconnect', 'the missed bid was accepted', bid.status === 'ACCEPTED', bid.message ?? '');
  await pages[0].waitForTimeout(4000);
  for (const [i, [name, , selector, expected]] of views.entries()) {
    const text = (await pages[i].locator(selector).first().textContent().catch(() => '')) ?? '';
    check('reconnect', `${name} catches up after reconnecting`, text.includes(expected), `expected ${expected}`);
    await pages[i].context().close();
  }
}

// ---------------------------------------------------------------- 6. a live room demo
{
  // A bidder raising a sealed bid is offered a minimum the server will accept.
  const bidder = await newPage();
  await signIn(bidder, 'Ava', /\/auctions/);
  await bidder.goto(`${BASE}/lots/${sealed.id}`);
  await bidder.waitForSelector('.bid-chips .chip');
  const placeLowestChip = async () => {
    await bidder.locator('.bid-chips .chip').first().click();
    await bidder.getByRole('button', { name: 'Place sealed bid' }).click();
    await bidder.waitForTimeout(900);
    return bidder.locator('.bid-panel .form-error').count();
  };
  check('room', 'the lowest suggested sealed bid is accepted', (await placeLowestChip()) === 0);
  check('room', 'so is the lowest suggested raise', (await placeLowestChip()) === 0);
  await bidder.context().close();

  // The seller can edit a fresh lot in place.
  const seller = await newPage();
  const event = ctx.db.get("SELECT id, owner_id FROM events WHERE owner_id = (SELECT id FROM users WHERE username = 'atelier')");
  const lot = ctx.lots.createLot({ eventId: event.id, sellerId: event.owner_id, title: 'Plain bowl', description: 'Turned by hand.', category: 'Craft', strategy: 'ENGLISH', startingCents: 1000, minIncrementCents: 100, durationMs: 600000 });
  await signIn(seller, 'Atelier', /\/seller/);
  const watcher = await newPage();
  await watcher.goto(`${BASE}/lots/${lot.id}`);
  await watcher.waitForSelector('h1:has-text("Plain bowl")');
  await seller.getByRole('button', { name: 'Edit Plain bowl' }).click();
  await seller.getByRole('dialog').getByLabel('Title').fill('Walnut bowl');
  await audit(seller, 'Edit lot dialog', '[role="dialog"]');
  await seller.getByRole('button', { name: 'Save changes' }).click();
  await watcher.waitForTimeout(1200);
  check('room', 'an edited lot updates on other screens', (await watcher.locator('h1').first().textContent()) === 'Walnut bowl');
  await seller.getByRole('button', { name: 'Withdraw Walnut bowl' }).click();
  await seller.getByRole('button', { name: 'Confirm: withdraw Walnut bowl' }).click();
  await watcher.waitForTimeout(1200);
  check('room', 'a withdrawn lot closes on other screens', (await watcher.locator('.bid-result').textContent())?.includes('withdrawn'));
  await seller.context().close();

  // The projector, opened before the showcase starts, on an event that is not the practice floor.
  const projector = await newPage({ viewport: { width: 1440, height: 900 } });
  await projector.goto(`${BASE}/audience`);
  await projector.waitForSelector('.audience-title');
  const admin = await newPage();
  await signIn(admin, 'Admin', /\/admin/);
  await admin.getByRole('button', { name: /showcase lot/ }).click();
  await projector.waitForTimeout(2500);
  const title = () => projector.locator('.audience-title').first().textContent();
  check('room', 'the projector switches to a new showcase lot', (await title())?.includes('Showcase'), (await title()) ?? '');
  for (let i = 0; i < 40; i++) await ctx.demo.botBid();
  await projector.waitForTimeout(1500);
  check('room', 'and stays on it while bots bid elsewhere', (await title())?.includes('Showcase'), (await title()) ?? '');
  const joinText = (await projector.locator('.audience-url').textContent()) ?? '';
  check('room', 'the QR address is one a phone can reach', !/localhost|127\.0\.0\.1/.test(joinText));

  // A rude name disappears from the projector as soon as the admin hides it.
  const reg = await (await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'joker', displayName: 'Rude Name', password: 'long-enough', role: 'BIDDER' }) })).json();
  const showcase = ctx.db.get('SELECT * FROM lots WHERE is_showcase = 1');
  await ctx.engine.placeBid(showcase.id, reg.user.id, showcase.starting_cents);
  await projector.waitForTimeout(1000);
  const seen = async () => ((await projector.locator('main').textContent()) ?? '').includes('Rude Name');
  const before = await seen();
  await admin.reload();
  await admin.getByRole('button', { name: 'Hide the name Rude Name' }).click();
  await projector.waitForTimeout(1500);
  check('room', 'hiding a name removes it from the projector', before && !(await seen()), `shown before: ${before}`);
  for (const [key, e] of axeFindings) if ([...e.where].includes('Edit lot dialog')) check('axe', key, false, e.sample);
  for (const p of [watcher, projector, admin]) await p.context().close();
}
check('console', 'no console errors or uncaught exceptions', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));

await browser.close();
ctx.auctionClock.stop();
ctx.hub.stop();
await app.close();
ctx.db.close();

// ---------------------------------------------------------------- report
const groups = [...new Set(results.map((r) => r.group))];
for (const g of groups) {
  const rs = results.filter((r) => r.group === g);
  console.log(`\n${g.toUpperCase()}  ${rs.filter((r) => r.ok).length}/${rs.length}`);
  for (const r of rs) console.log(`  ${r.ok ? '✔' : '✖'} ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length === 0 ? 'UI CHECKS PASSED' : 'UI CHECKS FAILED'}: ${results.length - failed.length}/${results.length} checks`);
process.exit(failed.length === 0 ? 0 : 1);
