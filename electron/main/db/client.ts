import { DatabaseSync, type StatementSync } from "node:sqlite";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import * as schema from "./schema";
import { MIGRATIONS } from "./migrations";

export type Orm = SqliteRemoteDatabase<typeof schema>;
type Param = string | number | bigint | null | Uint8Array;

function normalize(params: unknown[]): Param[] {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === "boolean") return p ? 1 : 0;
    if (typeof p === "number" || typeof p === "string" || typeof p === "bigint") return p;
    if (p instanceof Uint8Array) return p;
    return JSON.stringify(p);
  });
}

/**
 * SQLite access through Node's built-in `node:sqlite` (no native addon to
 * compile) with Drizzle ORM on top via the sqlite-proxy driver.
 *
 * All calls are synchronous underneath; callers that need atomicity must run
 * inside `transaction()` while holding the core mutex (the IPC router does).
 */
export class Database {
  readonly raw: DatabaseSync;
  readonly orm: Orm;
  private readonly arrayStatements = new Map<string, StatementSync>();
  private readonly objectStatements = new Map<string, StatementSync>();
  private depth = 0;

  constructor(readonly path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec("PRAGMA journal_mode = WAL;");
    this.raw.exec("PRAGMA foreign_keys = ON;");
    this.raw.exec("PRAGMA busy_timeout = 5000;");
    this.raw.exec("PRAGMA synchronous = NORMAL;");
    this.orm = drizzle(
      async (sql, params, method) => {
        const stmt = this.prepare(sql, true);
        const values = normalize(params);
        if (method === "run") {
          stmt.run(...values);
          return { rows: [] };
        }
        if (method === "get") {
          const row = stmt.get(...values) as unknown as unknown[] | undefined;
          return { rows: row as unknown as unknown[] };
        }
        return { rows: stmt.all(...values) as unknown as unknown[][] };
      },
      { schema },
    );
  }

  private prepare(sql: string, arrays: boolean): StatementSync {
    const cache = arrays ? this.arrayStatements : this.objectStatements;
    let stmt = cache.get(sql);
    if (!stmt) {
      stmt = this.raw.prepare(sql);
      if (arrays) stmt.setReturnArrays(true);
      if (cache.size > 500) cache.clear();
      cache.set(sql, stmt);
    }
    return stmt;
  }

  all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T[] {
    return this.prepare(sql, false).all(...normalize(params)) as T[];
  }

  get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): T | undefined {
    return this.prepare(sql, false).get(...normalize(params)) as T | undefined;
  }

  run(sql: string, params: unknown[] = []): { changes: number } {
    const r = this.prepare(sql, false).run(...normalize(params));
    return { changes: Number(r.changes) };
  }

  /** Nested-safe transaction (savepoints for inner levels). */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const level = this.depth++;
    const name = `sp_${level}`;
    this.raw.exec(level === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${name}`);
    try {
      const result = await fn();
      this.raw.exec(level === 0 ? "COMMIT" : `RELEASE ${name}`);
      return result;
    } catch (error) {
      this.raw.exec(level === 0 ? "ROLLBACK" : `ROLLBACK TO ${name}; RELEASE ${name}`);
      throw error;
    } finally {
      this.depth--;
    }
  }

  migrate(): string[] {
    this.raw.exec(
      "CREATE TABLE IF NOT EXISTS __migrations (tag TEXT PRIMARY KEY, hash TEXT NOT NULL, applied_at TEXT NOT NULL)",
    );
    const applied = new Set(this.all<{ tag: string }>("SELECT tag FROM __migrations").map((r) => r.tag));
    const ran: string[] = [];
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.tag)) continue;
      this.raw.exec("BEGIN IMMEDIATE");
      try {
        for (const statement of migration.statements) this.raw.exec(statement);
        this.run("INSERT INTO __migrations (tag, hash, applied_at) VALUES (?, ?, ?)", [
          migration.tag,
          migration.hash,
          new Date().toISOString(),
        ]);
        this.raw.exec("COMMIT");
        ran.push(migration.tag);
      } catch (error) {
        this.raw.exec("ROLLBACK");
        throw error;
      }
    }
    return ran;
  }

  integrityOk(): boolean {
    const row = this.get<{ integrity_check: string }>("PRAGMA integrity_check");
    return row?.integrity_check === "ok";
  }

  checkpoint(): void {
    this.raw.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  }

  close(): void {
    this.arrayStatements.clear();
    this.objectStatements.clear();
    if (this.raw.isOpen) this.raw.close();
  }
}

export { schema };
