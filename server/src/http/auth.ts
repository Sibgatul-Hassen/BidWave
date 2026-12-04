import type { FastifyRequest } from 'fastify';
import type { AppContext } from '../context.ts';
import { forbidden, unauthorized } from '../domain/errors.ts';
import type { Role, UserRow } from '../domain/types.ts';

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  trustScore: number;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export function publicUser(row: UserRow): AuthUser {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role, trustScore: row.trust_score };
}

/** Resolve the bearer token (if any) to a fresh user row. Role changes take effect immediately. */
export async function authenticate(ctx: AppContext, request: FastifyRequest): Promise<AuthUser | null> {
  const header = request.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const claims = await ctx.tokens.verify(header.slice(7).trim());
  if (!claims) return null;
  const row = ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', claims.userId);
  return row ? publicUser(row) : null;
}

export function requireUser(request: FastifyRequest): AuthUser {
  if (!request.user) throw unauthorized();
  return request.user;
}

export function requireRole(request: FastifyRequest, ...roles: Role[]): AuthUser {
  const user = requireUser(request);
  if (!roles.includes(user.role)) {
    throw forbidden(`This action is for ${roles.map((r) => r.toLowerCase()).join(' or ')} accounts.`);
  }
  return user;
}
