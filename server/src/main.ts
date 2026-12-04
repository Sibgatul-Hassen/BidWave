import { existsSync } from 'node:fs';
import { buildApp } from './app.ts';
import { loadConfig, WEB_DIST } from './config.ts';
import { createContext } from './context.ts';
import { DEMO_PASSWORD } from './db/seed.ts';

const config = loadConfig();
const ctx = await createContext(config);
const app = await buildApp(ctx);

ctx.hub.startHeartbeat();
ctx.auctionClock.start(500);
if (config.demoMode) ctx.demo.start();

await app.listen({ port: config.port, host: config.host });

const webReady = existsSync(WEB_DIST);
console.log(`
  BidWave is live on port ${config.port}
  ${webReady ? `App:      http://localhost:${config.port}` : 'App:      run "npm run dev" (Vite) or "npm run build" first'}
  API:      http://localhost:${config.port}/api/health
  Demo:     ${config.demoMode ? 'on (labelled bots keep the practice floor moving; DEMO_MODE=off to disable)' : 'off'}
  Accounts: admin, atelier, civic, ava, noah, mira, leo (password "${DEMO_PASSWORD}")
`);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, closing BidWave...`);
  ctx.demo.stop();
  ctx.auctionClock.stop();
  ctx.hub.stop();
  await app.close();
  ctx.db.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
