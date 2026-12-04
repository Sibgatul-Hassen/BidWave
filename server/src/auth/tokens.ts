import { jwtVerify, SignJWT } from 'jose';
import { ROLES, type Role } from '../domain/types.ts';

export interface TokenClaims {
  userId: number;
  role: Role;
}

export class TokenService {
  readonly #key: Uint8Array;
  readonly #ttlSeconds: number;

  constructor(secret: string, ttlSeconds: number) {
    this.#key = new TextEncoder().encode(secret);
    this.#ttlSeconds = ttlSeconds;
  }

  issue(claims: TokenClaims): Promise<string> {
    return new SignJWT({ role: claims.role })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(String(claims.userId))
      .setIssuer('bidwave')
      .setIssuedAt()
      .setExpirationTime(`${this.#ttlSeconds}s`)
      .sign(this.#key);
  }

  async verify(token: string): Promise<TokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.#key, { algorithms: ['HS256'], issuer: 'bidwave' });
      const userId = Number(payload.sub);
      const role = payload.role as Role;
      if (!Number.isSafeInteger(userId) || !ROLES.includes(role)) return null;
      return { userId, role };
    } catch {
      return null;
    }
  }
}
