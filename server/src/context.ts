import type { AppConfig } from './config.ts';
import { LoginThrottle } from './auth/LoginThrottle.ts';
import { hashPassword, verifyPassword } from './auth/password.ts';
import { TokenService } from './auth/tokens.ts';
import { BoundedExecutor } from './concurrency/BoundedExecutor.ts';
import { KeyedMutex } from './concurrency/KeyedMutex.ts';
import { Database } from './db/database.ts';
import { seedIfEmpty } from './db/seed.ts';
import { formatCents, setCurrency } from './domain/money.ts';
import { AuctionClock } from './engine/AuctionClock.ts';
import { BidEngine } from './engine/BidEngine.ts';
import { FraudDetector } from './engine/FraudDetector.ts';
import { LeaderboardService } from './engine/Leaderboard.ts';
import { createPublisher } from './realtime/publisher.ts';
import { SocketHub } from './realtime/SocketHub.ts';
import { audit } from './services/audit.ts';
import { DemoActivity } from './services/DemoActivity.ts';
import { LotService } from './services/LotService.ts';
import { Views } from './services/views.ts';
import { SqliteLotStore } from './store/SqliteLotStore.ts';

export interface AppContext {
  config: AppConfig;
  clock: () => number;
  db: Database;
  store: SqliteLotStore;
  locks: KeyedMutex;
  executor: BoundedExecutor;
  engine: BidEngine;
  auctionClock: AuctionClock;
  leaderboard: LeaderboardService;
  fraud: FraudDetector;
  views: Views;
  hub: SocketHub;
  lots: LotService;
  demo: DemoActivity;
  tokens: TokenService;
  loginThrottle: LoginThrottle;
}

/** Composition root: builds every service once and wires them together. */
export async function createContext(config: AppConfig, opts: { clock?: () => number; seed?: boolean } = {}): Promise<AppContext> {
  const clock = opts.clock ?? Date.now;
  setCurrency(config.currency);

  const db = new Database(config.dbPath);
  const seeded = opts.seed === false ? false : await seedIfEmpty(db, clock());

  if (config.adminPassword) {
    const admin = db.get<{ id: number; password_hash: string }>("SELECT id, password_hash FROM users WHERE username = 'admin'");
    if (admin && !(await verifyPassword(config.adminPassword, admin.password_hash))) {
      db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(config.adminPassword), admin.id);
    }
  }

  const store = new SqliteLotStore(db);
  const leaderboard = new LeaderboardService((lotId) =>
    store.standingsSync(lotId).map((s) => ({ bidderId: s.bidderId, amountCents: s.bestCents, bidId: s.firstBidId })),
  );
  const views = new Views(db, store, leaderboard);
  const hub = new SocketHub();
  const fraud = new FraudDetector(db, config.engine, clock);

  const publish = createPublisher({
    hub,
    views,
    db,
    clock,
    listeners: [
      (event) => {
        if (event.kind !== 'closed') return;
        const winner = views.name(event.lot.winner_id);
        audit(
          db,
          event.lot.seller_id,
          'LOT_CLOSED',
          winner
            ? `"${event.lot.title}" sold to ${winner} for ${formatCents(event.lot.final_cents ?? 0)}`
            : `"${event.lot.title}" ${event.lot.withdrawn ? 'was withdrawn' : 'closed without a winner'}`,
          clock(),
        );
        fraud.analyze();
      },
    ],
  });

  const locks = new KeyedMutex();
  const executor = new BoundedExecutor(config.engine.workerConcurrency, config.engine.queueCapacity);
  const engine = new BidEngine({ store, locks, executor, config: config.engine, clock, publish, fraud, leaderboard });
  const auctionClock = new AuctionClock({ engine, store, publish, clock });
  const lots = new LotService(db, publish, clock);
  const demo = new DemoActivity({ db, engine, lots, clock });
  const tokens = new TokenService(config.jwtSecret, config.tokenTtlSeconds);

  if (seeded) fraud.analyze();

  return {
    config,
    clock,
    db,
    store,
    locks,
    executor,
    engine,
    auctionClock,
    leaderboard,
    fraud,
    views,
    hub,
    lots,
    demo,
    tokens,
    loginThrottle: new LoginThrottle(undefined, clock),
  };
}
