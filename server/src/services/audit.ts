import type { Database } from '../db/database.ts';

export type AuditAction =
  | 'REGISTER'
  | 'LOGIN'
  | 'LOGIN_FAILED'
  | 'EVENT_CREATED'
  | 'LOT_CREATED'
  | 'LOT_CLOSED'
  | 'NAME_HIDDEN'
  | 'FLAG_RAISED'
  | 'FLAG_RESOLVED'
  | 'LAB_RUN'
  | 'SHOWCASE_CREATED'
  | 'ANALYSIS_RUN';

export function audit(db: Database, userId: number | null, action: AuditAction, detail: string, ts = Date.now()): void {
  db.run('INSERT INTO audit_log (user_id, action, detail, ts) VALUES (?, ?, ?, ?)', userId, action, detail.slice(0, 500), ts);
}
