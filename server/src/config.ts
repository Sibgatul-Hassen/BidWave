import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const here = dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = resolve(here, '..');
export const WEB_DIST = resolve(SERVER_ROOT, '..', 'web', 'dist');

// Optional local overrides: load the repo-root .env when present (silently skipped otherwise).
// A UTF-8 byte-order mark (which some Windows editors add) is stripped, so the first key is not lost.
// Real environment variables always win.
const ENV_FILE = resolve(SERVER_ROOT, '..', '.env');
if (existsSync(ENV_FILE)) {
  const parsed = parseEnv(readFileSync(ENV_FILE, 'utf8').replace(/^﻿/, ''));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
}

export interface EngineConfig {
  /** Anti-sniping: a bid placed this close to the end extends the lot. */
  antiSnipeWindowMs: number;
  /** Anti-sniping: how much time each extension adds. */
  antiSnipeExtensionMs: number;
  /** Hard cap so a lot cannot be extended forever. */
  maxExtensions: number;
  /** Bid-velocity fraud rule: more than this many attempts... */
  velocityMaxAttempts: number;
  /** ...within this window, by one bidder on one lot, is throttled and flagged. */
  velocityWindowMs: number;
  /** Bounded bid-processing pool: tasks allowed in flight at once. */
  workerConcurrency: number;
  /** Bounded bid-processing pool: tasks allowed to wait before we push back with 503. */
  queueCapacity: number;
}

export interface AppConfig {
  port: number;
  host: string;
  dbPath: string;
  jwtSecret: string;
  tokenTtlSeconds: number;
  demoMode: boolean;
  /** Replaces the demo admin password. Without it, that account only works on this computer. */
  adminPassword?: string;
  currency: string;
  engine: EngineConfig;
}

export const defaultEngineConfig: EngineConfig = {
  antiSnipeWindowMs: 10_000,
  antiSnipeExtensionMs: 30_000,
  maxExtensions: 20,
  velocityMaxAttempts: 8,
  velocityWindowMs: 10_000,
  workerConcurrency: 16,
  queueCapacity: 2_000,
};

/**
 * The signing secret comes from JWT_SECRET. Without it we generate a random one
 * on first boot and keep it in the git-ignored data folder, so sessions survive
 * restarts but nothing secret is ever committed.
 */
function resolveSecret(dataDir: string): string {
  const fromEnv = process.env.JWT_SECRET;
  if (fromEnv && fromEnv.length >= 32) return fromEnv;
  const file = resolve(dataDir, 'dev-secret');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(dataDir, { recursive: true });
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(file, secret, { encoding: 'utf8', mode: 0o600 });
  return secret;
}

function adminPassword(): string | undefined {
  const password = process.env.ADMIN_PASSWORD;
  if (password && password.length < 8) throw new Error('ADMIN_PASSWORD needs at least 8 characters.');
  return password || undefined;
}

export function loadConfig(): AppConfig {
  const dataDir = resolve(SERVER_ROOT, '.data');
  const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : resolve(dataDir, 'bidwave.db');
  mkdirSync(dirname(dbPath), { recursive: true });
  return {
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '0.0.0.0',
    dbPath,
    jwtSecret: resolveSecret(dataDir),
    tokenTtlSeconds: 12 * 60 * 60,
    demoMode: (process.env.DEMO_MODE ?? 'on').toLowerCase() !== 'off',
    adminPassword: adminPassword(),
    currency: process.env.CURRENCY ?? 'USD',
    engine: { ...defaultEngineConfig },
  };
}
