import { mkdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type DirectDeliveryVersion = { requestId: string; revision: number };
export type DirectDeliverySnapshot<T> = DirectDeliveryVersion & { projectKey: string; value: T };

type LedgerErrorCode = 'active-delivery' | 'delivery-not-found' | 'stale-delivery';

export class DirectDeliveryLedgerError extends Error {
  readonly code: LedgerErrorCode;

  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = 'DirectDeliveryLedgerError';
    this.code = code;
  }
}

type Row = { project_key: string; request_id: string; revision: number; data: string; active: number };
const completedPageSize = 10;

// The caller resolves real paths and checks the selected workspace and Git identity.
function projectIdentity(projectKey: string): string {
  if (!isAbsolute(projectKey)) throw new TypeError('A canonical workspace root is required.');
  const root = resolve(projectKey);
  return process.platform === 'win32' ? root.toLowerCase() : root;
}

function snapshot<T>(row: Row): DirectDeliverySnapshot<T> {
  return { projectKey: row.project_key, requestId: row.request_id, revision: row.revision, value: JSON.parse(row.data) as T };
}

function encode(value: unknown): string {
  if (value instanceof Promise) throw new TypeError('Ledger updates must be synchronous.');
  const data = JSON.stringify(value);
  if (data === undefined) throw new TypeError('Ledger entries must be JSON serializable.');
  return data;
}

export class DirectDeliveryLedger {
  readonly #db: DatabaseSync;

  constructor(root: string) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.#db = new DatabaseSync(join(realpathSync(root), 'direct-delivery.sqlite'));
    try {
      this.#db.exec(`
        PRAGMA busy_timeout=5000;
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS delivery (
          id INTEGER PRIMARY KEY,
          project_key TEXT NOT NULL,
          request_id TEXT NOT NULL,
          revision INTEGER NOT NULL DEFAULT 1,
          data TEXT NOT NULL CHECK(json_valid(data)),
          active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0, 1)),
          UNIQUE(project_key, request_id)
        ) STRICT;
        CREATE UNIQUE INDEX IF NOT EXISTS delivery_active_project ON delivery(project_key) WHERE active = 1;
        CREATE INDEX IF NOT EXISTS delivery_project_history ON delivery(project_key, id DESC);
      `);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close(): void {
    this.#db.close();
  }

  #transaction<T>(operation: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.#db.exec('COMMIT');
      return result;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  #activeRow(key: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM delivery WHERE project_key = ? AND active = 1').get(key) as Row | undefined;
  }

  #requestRow(key: string, requestId: string): Row | undefined {
    return this.#db.prepare('SELECT * FROM delivery WHERE project_key = ? AND request_id = ?').get(key, requestId) as Row | undefined;
  }

  get<T>(projectKey: string): T | undefined {
    return this.snapshot<T>(projectKey)?.value;
  }

  request<T>(projectKey: string, requestId: string): T | undefined {
    const row = this.#requestRow(projectIdentity(projectKey), requestId);
    return row && snapshot<T>(row).value;
  }

  latest<T>(projectKey: string): T | undefined {
    const key = projectIdentity(projectKey);
    const row = this.#db.prepare('SELECT * FROM delivery WHERE project_key = ? ORDER BY id DESC LIMIT 1').get(key) as Row | undefined;
    return row && snapshot<T>(row).value;
  }

  completed<T>(projectKey: string, identity: string, runtime: string, beforeId?: number): { values: T[]; nextCursor?: number } {
    const cursor = beforeId === undefined ? [] : [beforeId];
    const rows = this.#db.prepare(`SELECT id, data FROM delivery
      WHERE project_key = ? AND active = 0 AND json_extract(data, '$.identity') = ? AND json_extract(data, '$.runtime') = ?
      AND json_extract(data, '$.closed') IN ('delivered', 'canceled') ${beforeId === undefined ? '' : 'AND id < ?'}
      ORDER BY id DESC LIMIT ?`).all(projectIdentity(projectKey), identity, runtime, ...cursor, completedPageSize + 1) as { id: number; data: string }[];
    return {
      values: rows.slice(0, completedPageSize).map(row => JSON.parse(row.data) as T),
      ...(rows.length > completedPageSize ? { nextCursor: rows[completedPageSize - 1]!.id } : {}),
    };
  }

  latestValue<T, U>(projectKey: string, select: (value: T) => U | undefined): U | undefined {
    const rows = this.#db.prepare('SELECT * FROM delivery WHERE project_key = ? ORDER BY id DESC')
      .iterate(projectIdentity(projectKey));
    for (const row of rows) {
      const selected = select(snapshot<T>(row as Row).value);
      if (selected !== undefined) return selected;
    }
  }

  snapshot<T>(projectKey: string): DirectDeliverySnapshot<T> | undefined {
    const row = this.#activeRow(projectIdentity(projectKey));
    return row && snapshot<T>(row);
  }

  active<T>(): DirectDeliverySnapshot<T>[] {
    const rows = this.#db.prepare('SELECT * FROM delivery WHERE active = 1 ORDER BY id').all() as Row[];
    return rows.map(row => snapshot<T>(row));
  }

  create<T>(projectKey: string, requestId: string, value: T, validate?: () => void): { value: T; created: boolean } {
    const key = projectIdentity(projectKey);
    if (!requestId.trim()) throw new TypeError('A request ID is required.');
    return this.#transaction(() => {
      validate?.();
      const previous = this.#requestRow(key, requestId);
      if (previous) return { value: snapshot<T>(previous).value, created: false };
      if (this.#activeRow(key)) {
        throw new DirectDeliveryLedgerError('active-delivery', 'The project already has an active delivery.');
      }
      const data = encode(value);
      this.#db.prepare('INSERT INTO delivery (project_key, request_id, data) VALUES (?, ?, ?)').run(key, requestId, data);
      return { value: JSON.parse(data) as T, created: true };
    });
  }

  #replace<T>(row: Row, updater: (current: T) => T, active: boolean): DirectDeliverySnapshot<T> {
    const data = encode(updater(snapshot<T>(row).value));
    const result = this.#db.prepare(`UPDATE delivery SET data = ?, active = ?, revision = revision + 1
      WHERE project_key = ? AND request_id = ? AND active = 1 AND revision = ?`)
      .run(data, Number(active), row.project_key, row.request_id, row.revision);
    if (result.changes !== 1) throw new DirectDeliveryLedgerError('stale-delivery', 'The active delivery changed.');
    return snapshot<T>({ ...row, data, revision: row.revision + 1 });
  }

  update<T>(projectKey: string, updater: (current: T) => T, requestId?: string): T {
    const key = projectIdentity(projectKey);
    return this.#transaction(() => {
      const row = this.#activeRow(key);
      if (!row) throw new DirectDeliveryLedgerError('delivery-not-found', 'The project has no active delivery.');
      if (requestId !== undefined && requestId !== row.request_id) {
        throw new DirectDeliveryLedgerError('stale-delivery', 'The active delivery changed.');
      }
      return this.#replace(row, updater, true).value;
    });
  }

  compareAndSwap<T>(projectKey: string, expected: DirectDeliveryVersion, updater: (current: T) => T): DirectDeliverySnapshot<T> {
    const key = projectIdentity(projectKey);
    return this.#transaction(() => {
      const row = this.#activeRow(key);
      if (!row || row.request_id !== expected.requestId || row.revision !== expected.revision) {
        throw new DirectDeliveryLedgerError('stale-delivery', 'The active delivery changed.');
      }
      return this.#replace(row, updater, true);
    });
  }

  finish<T>(projectKey: string, requestId: string, updater: (current: T) => T): T {
    const key = projectIdentity(projectKey);
    return this.#transaction(() => {
      const row = this.#requestRow(key, requestId);
      if (!row) throw new DirectDeliveryLedgerError('delivery-not-found', 'The delivery request does not exist.');
      return row.active ? this.#replace(row, updater, false).value : snapshot<T>(row).value;
    });
  }
}

export function createDirectDeliveryLedger(root: string): DirectDeliveryLedger {
  return new DirectDeliveryLedger(root);
}
