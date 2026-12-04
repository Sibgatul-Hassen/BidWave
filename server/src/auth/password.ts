import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const N = 16_384;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;

function derive(password: string, salt: Buffer, n = N, r = R, p = P): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFKC'), salt, KEY_LENGTH, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

/** Hash with scrypt, a memory-hard KDF. Format: scrypt$N$r$p$salt$hash (base64url). */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt);
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** A real scrypt hash of a random secret, used to spend the same time on logins that cannot succeed. */
let dummyHash: Promise<string> | null = null;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(24).toString('base64url')));

async function verifyAgainst(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = await derive(password, Buffer.from(salt, 'base64url'), Number(n), Number(r), Number(p));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * Constant-effort verification. Every call performs one full scrypt
 * derivation, even for accounts whose hash is unusable (demo bots), so
 * response time does not reveal anything about the account.
 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored.startsWith('scrypt$')) {
    await verifyAgainst(password, await getDummyHash());
    return false;
  }
  return verifyAgainst(password, stored);
}

/**
 * Burn the same time as a real verification, for usernames that do not exist.
 * Without it, "unknown user" answers instantly while a real account takes
 * about 50 ms, and an attacker could test which usernames exist.
 */
export async function verifyNobody(password: string): Promise<false> {
  await verifyAgainst(password, await getDummyHash());
  return false;
}

/** A hash nobody can log in with, used for automated demo bots. */
export function unusableHash(): string {
  return `disabled$${randomBytes(18).toString('base64url')}`;
}
