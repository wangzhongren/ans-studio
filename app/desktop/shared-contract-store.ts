import { lstatSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type ContractRef = { contractId: string; version: string; digest: string };
export type ContractVersion = ContractRef & { owner: string; data: string; sequence: number };
export type ContractBinding = ContractRef & { client: string; target: string };
export type ContractPin = ContractBinding & { requestId: string; taskId: string | null };
export type ContractRequest = Omit<ContractPin, 'taskId' | 'digest'> & { reason: string };

// Only the desktop profile owns these records. Never open the delivery ledger or a caller-provided path here.
export class SharedContractStore {
  readonly #db: DatabaseSync;

  constructor(root: string) {
    const file = join(realpathSync(root), 'shared-contracts.sqlite');
    const entry = lstatSync(file, { throwIfNoEntry: false });
    if (entry && (!entry.isFile() || entry.nlink !== 1)) throw new Error('Invalid shared contract store.');
    this.#db = new DatabaseSync(file);
    try {
      this.#db.exec(`
        PRAGMA busy_timeout=5000;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS versions (
          sequence INTEGER PRIMARY KEY, client TEXT NOT NULL, owner TEXT NOT NULL, contractId TEXT NOT NULL,
          version TEXT NOT NULL, digest TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(client,contractId,version)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS bindings (
          target TEXT PRIMARY KEY, client TEXT NOT NULL, contractId TEXT NOT NULL, version TEXT NOT NULL, digest TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS changes (
          client TEXT NOT NULL, target TEXT NOT NULL, contractId TEXT NOT NULL, version TEXT NOT NULL,
          requestId TEXT NOT NULL, reason TEXT NOT NULL, PRIMARY KEY(client,contractId,requestId)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS pins (
          target TEXT NOT NULL, requestId TEXT NOT NULL, client TEXT NOT NULL, contractId TEXT NOT NULL,
          version TEXT NOT NULL, digest TEXT NOT NULL, taskId TEXT UNIQUE, PRIMARY KEY(target,requestId)
        ) STRICT;
      `);
    } catch (error) { this.close(); throw error; }
  }

  close() { this.#db.close(); }

  version(client: string, contractId: string, version?: string) {
    const rows = this.#db.prepare('SELECT * FROM versions WHERE client=? AND contractId=? AND (? IS NULL OR version=?) ORDER BY sequence DESC LIMIT 1');
    return rows.get(client, contractId, version ?? null, version ?? null) as ContractVersion | undefined;
  }

  publish(client: string, owner: string, ref: ContractRef, data: string) {
    this.#db.prepare('INSERT INTO versions(client,owner,contractId,version,digest,data) VALUES(?,?,?,?,?,?)')
      .run(client, owner, ref.contractId, ref.version, ref.digest, data);
  }

  binding(target: string) {
    return this.#db.prepare('SELECT * FROM bindings WHERE target=?').get(target) as ContractBinding | undefined;
  }

  bind({ client, target, contractId, version, digest }: ContractBinding) {
    this.#db.prepare('INSERT OR REPLACE INTO bindings VALUES(?,?,?,?,?)').run(target, client, contractId, version, digest);
  }

  requests(client: string, contractId: string) {
    return this.#db.prepare('SELECT * FROM changes WHERE client=? AND contractId=? ORDER BY rowid')
      .all(client, contractId) as ContractRequest[];
  }

  request({ client, target, contractId, version, requestId, reason }: ContractRequest) {
    this.#db.prepare('INSERT INTO changes VALUES(?,?,?,?,?,?)').run(client, target, contractId, version, requestId, reason);
  }

  pins(client: string, target: string, contractId: string) {
    return this.#db.prepare('SELECT * FROM pins WHERE client=? AND target=? AND contractId=? ORDER BY rowid')
      .all(client, target, contractId) as ContractPin[];
  }

  pin(target: string, requestId: string) {
    return this.#db.prepare('SELECT * FROM pins WHERE target=? AND requestId=?').get(target, requestId) as ContractPin | undefined;
  }

  reserve({ target, client, contractId, version, digest }: ContractBinding, requestId: string) {
    this.#db.prepare('INSERT INTO pins VALUES(?,?,?,?,?,?,NULL)').run(target, requestId, client, contractId, version, digest);
  }

  release(target: string, requestId: string) {
    this.#db.prepare('DELETE FROM pins WHERE target=? AND requestId=? AND taskId IS NULL').run(target, requestId);
  }

  attach(target: string, requestId: string, taskId: string) {
    const result = this.#db.prepare('UPDATE pins SET taskId=? WHERE target=? AND requestId=? AND taskId IS NULL')
      .run(taskId, target, requestId);
    if (result.changes !== 1) throw new Error('Invalid contract reservation.');
  }
}
