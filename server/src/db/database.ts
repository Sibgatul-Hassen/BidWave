import { DatabaseSync } from 'node:sqlite';
import { LIVE_FLOOR_TITLE, SCHEMA } from './schema.ts';

export type SqlParam = null | number | bigint | string | Uint8Array;

/** True when an error is SQLite rejecting a write that would break a UNIQUE constraint. */
export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { errcode, message } = error as { errcode?: number; message?: string };
  return errcode === 2067 /* SQLITE_CONSTRAINT_UNIQUE */ || /UNIQUE constraint failed/i.test(message ?? '');
}

/**
 * Thin wrapper around Node's built-in SQLite driver: cached prepared
 * statements, typed helpers and a synchronous transaction helper.
 *
 * Transactions are deliberately synchronous. One connection is shared by the
 * whole process, and an `await` inside BEGIN...COMMIT would let another task's
 * statements slip into our transaction. Keeping the body synchronous makes
 * each transaction indivisible.
 */
export class Database {
  readonly raw: DatabaseSync;
  #statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  #inTransaction = false;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    if (path !== ':memory:') this.raw.exec('PRAGMA journal_mode = WAL;');
    this.raw.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
    this.raw.exec(SCHEMA);
    this.#migrate();
  }

  /** Upgrade databases created by earlier versions. Every step is safe to repeat. */
  #migrate(): void {
    const addFlag = (table: 'events' | 'lots', column: string): boolean => {
      if (this.all<{ name: string }>(`PRAGMA table_info(${table})`).some((c) => c.name === column)) return false;
      this.raw.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
      return true;
    };
    addFlag('lots', 'is_showcase');
    addFlag('lots', 'withdrawn');
    if (addFlag('events', 'is_practice')) {
      // Older versions recognised the floor by title. Only the seeded, admin-owned one qualifies.
      this.run(
        `UPDATE events SET is_practice = 1 WHERE id = (
           SELECT MIN(e.id) FROM events e JOIN users u ON u.id = e.owner_id WHERE e.title = ? AND u.role = 'ADMIN')`,
        LIVE_FLOOR_TITLE,
      );
    }
    this.raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_events_practice ON events(is_practice) WHERE is_practice = 1');
  }

  #prepare(sql: string) {
    let statement = this.#statements.get(sql);
    if (!statement) {
      statement = this.raw.prepare(sql);
      this.#statements.set(sql, statement);
    }
    return statement;
  }

  get<T>(sql: string, ...params: SqlParam[]): T | undefined {
    return this.#prepare(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: SqlParam[]): T[] {
    return this.#prepare(sql).all(...params) as T[];
  }

  run(sql: string, ...params: SqlParam[]): { changes: number; lastId: number } {
    const result = this.#prepare(sql).run(...params);
    return { changes: Number(result.changes), lastId: Number(result.lastInsertRowid) };
  }

  /** Run `fn` inside BEGIN IMMEDIATE ... COMMIT; any throw rolls everything back. */
  transaction<T>(fn: () => T): T {
    if (this.#inTransaction) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.#inTransaction = true;
    try {
      const result = fn();
      this.raw.exec('COMMIT');
      return result;
    } catch (error) {
      this.raw.exec('ROLLBACK');
      throw error;
    } finally {
      this.#inTransaction = false;
    }
  }

  close(): void {
    this.#statements.clear();
    this.raw.close();
  }
}
