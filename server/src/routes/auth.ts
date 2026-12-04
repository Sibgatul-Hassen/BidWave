import type { FastifyInstance } from 'fastify';
import { hashPassword, verifyNobody, verifyPassword } from '../auth/password.ts';
import type { AppContext } from '../context.ts';
import { isUniqueViolation } from '../db/database.ts';
import { DEMO_PASSWORD } from '../db/seed.ts';
import { AppError } from '../domain/errors.ts';
import type { UserRow } from '../domain/types.ts';
import { publicUser, requireUser } from '../http/auth.ts';
import { isLocalRequest } from '../http/network.ts';
import { loginSchema, parse, registerSchema } from '../http/validation.ts';
import { audit } from '../services/audit.ts';

const usernameTaken = () => new AppError(409, 'USERNAME_TAKEN', 'That username is taken. Try another.');
const badCredentials = () => new AppError(401, 'BAD_CREDENTIALS', 'That username and password do not match.');

export function authRoutes(ctx: AppContext) {
  return async (app: FastifyInstance) => {
    app.post('/auth/register', async (request, reply) => {
      const body = parse(registerSchema, request.body);
      // Fast path for the common case. The UNIQUE constraint below is the real guarantee.
      if (ctx.db.get('SELECT id FROM users WHERE username = ?', body.username)) throw usernameTaken();
      const hash = await hashPassword(body.password);
      const now = ctx.clock();
      let lastId: number;
      try {
        ({ lastId } = ctx.db.run(
          'INSERT INTO users (username, display_name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)',
          body.username,
          body.displayName,
          hash,
          body.role,
          now,
        ));
      } catch (error) {
        // Two simultaneous sign-ups for one name can both pass the check above while hashing;
        // the database refuses the second insert, and the client gets the same 409 as usual.
        if (isUniqueViolation(error)) throw usernameTaken();
        throw error;
      }
      audit(ctx.db, lastId, 'REGISTER', `New ${body.role.toLowerCase()} account`, now);
      const user = publicUser(ctx.db.get<UserRow>('SELECT * FROM users WHERE id = ?', lastId)!);
      const token = await ctx.tokens.issue({ userId: user.id, role: user.role });
      return reply.status(201).send({ token, user });
    });

    app.post('/auth/login', async (request) => {
      const body = parse(loginSchema, request.body);
      const row = ctx.db.get<UserRow>('SELECT * FROM users WHERE username = ?', body.username);
      if (!row) {
        // Spend the same time as a real check, so the response does not reveal that the name is unused.
        await verifyNobody(body.password);
        throw badCredentials();
      }

      // Reserve before the slow password check: caps parallel guessing and keeps the failure count race-free.
      const gate = ctx.loginThrottle.reserve(row.id);
      if (!gate.allowed) {
        const seconds = Math.max(1, Math.ceil(gate.retryAfterMs / 1000));
        const message = gate.locked
          ? `Too many wrong passwords. Try again in ${seconds} seconds.`
          : 'Lots of sign-ins on this account right now. Try again in a moment.';
        throw new AppError(429, 'TOO_MANY_ATTEMPTS', message);
      }

      let ok = false;
      try {
        ok = await verifyPassword(body.password, row.password_hash);
      } finally {
        ctx.loginThrottle.settle(row.id, ok);
      }
      const now = ctx.clock();
      if (!ok) {
        audit(ctx.db, row.id, 'LOGIN_FAILED', 'Wrong password', now);
        throw badCredentials();
      }
      // The demo password is public, so in a room full of phones it must not open the admin console.
      if (row.role === 'ADMIN' && body.password === DEMO_PASSWORD && !isLocalRequest(request)) {
        throw new AppError(403, 'LOCAL_ONLY', 'The demo admin account only works on the computer running BidWave.');
      }
      audit(ctx.db, row.id, 'LOGIN', 'Signed in', now);
      const user = publicUser(row);
      return { token: await ctx.tokens.issue({ userId: user.id, role: user.role }), user };
    });

    app.get('/auth/me', async (request) => ({ user: requireUser(request) }));
  };
}
