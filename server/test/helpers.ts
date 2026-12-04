import { defaultEngineConfig, type AppConfig } from '../src/config.ts';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    host: '127.0.0.1',
    dbPath: ':memory:',
    jwtSecret: 'test-secret-that-is-long-enough-for-hs256-signing',
    tokenTtlSeconds: 3600,
    demoMode: false,
    currency: 'USD',
    engine: { ...defaultEngineConfig },
    ...overrides,
  };
}

/** Deterministic shuffle so failures are reproducible. */
export function shuffled<T>(items: T[], seed = 42): T[] {
  const out = [...items];
  let s = seed;
  const rand = () => {
    s = (s * 1_103_515_245 + 12_345) % 2_147_483_648;
    return s / 2_147_483_648;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
