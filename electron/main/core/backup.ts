import { backup as sqliteBackup, DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { desc, eq } from "drizzle-orm";
import * as t from "../db/schema";
import { Database } from "../db/client";
import { AppError } from "./errors";
import { newId, sha256 } from "./crypto";
import type { Core } from "./core";

export interface BackupPaths {
  dataFile: string;
  defaultDir: string;
}

function stamp(d = new Date()): string {
  return d.toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

export class BackupService {
  constructor(
    private readonly core: Core,
    private readonly paths: BackupPaths,
  ) {}

  async directory(): Promise<string> {
    const settings = await this.core.getSettings();
    const dir = settings.backupDir || this.paths.defaultDir;
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Online, consistent copy of the live database (SQLite backup API). */
  async create(kind: "manual" | "auto" | "pre-restore"): Promise<{ id: string; path: string }> {
    const dir = await this.directory();
    const fileName = `solvaryn-${this.core.product.productId}-${stamp(this.core.now())}-${kind}.db`;
    const target = join(dir, fileName);
    const tmp = `${target}.part`;
    await sqliteBackup(this.core.db.raw, tmp);
    renameSync(tmp, target);
    const checksum = sha256(readFileSync(target));
    const id = newId();
    await this.core.orm.insert(t.backups).values({ id, fileName, path: target, size: statSync(target).size, kind, checksum });
    await this.prune();
    return { id, path: target };
  }

  async list() {
    const rows = await this.core.orm.select().from(t.backups).orderBy(desc(t.backups.createdAt));
    return rows.map((r) => ({ ...r, exists: existsSync(r.path) }));
  }

  async remove(id: string): Promise<void> {
    const row = await this.core.orm.select().from(t.backups).where(eq(t.backups.id, id)).get();
    if (!row) throw new AppError("NOT_FOUND");
    if (existsSync(row.path)) unlinkSync(row.path);
    await this.core.orm.delete(t.backups).where(eq(t.backups.id, id));
  }

  /** Keep the N most recent automatic backups. */
  async prune(): Promise<void> {
    const settings = await this.core.getSettings();
    const autos = (await this.list()).filter((b) => b.kind === "auto");
    for (const b of autos.slice(settings.backupKeep)) {
      try {
        if (existsSync(b.path)) unlinkSync(b.path);
      } catch {
        /* file locked: retry next time */
      }
      await this.core.orm.delete(t.backups).where(eq(t.backups.id, b.id));
    }
  }

  async isDue(): Promise<boolean> {
    const settings = await this.core.getSettings();
    if (!settings.backupAuto) return false;
    const last = (await this.list()).find((b) => b.kind === "auto");
    if (!last) return true;
    return this.core.now().getTime() - new Date(last.createdAt).getTime() >= settings.backupIntervalHours * 3600_000;
  }

  /** Checks that a file is a readable Solvaryn database for this product line. */
  static validate(file: string): { ok: true; migrations: string[] } | { ok: false; reason: string } {
    if (!existsSync(file)) return { ok: false, reason: "backup.err.missing" };
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string } | undefined;
      if (integrity?.integrity_check !== "ok") return { ok: false, reason: "backup.err.corrupt" };
      const tables = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
      if (!tables.has("__migrations") || !tables.has("company") || !tables.has("users")) return { ok: false, reason: "backup.err.notSolvaryn" };
      const migrations = (db.prepare("SELECT tag FROM __migrations ORDER BY tag").all() as { tag: string }[]).map((r) => r.tag);
      return { ok: true, migrations };
    } catch {
      return { ok: false, reason: "backup.err.corrupt" };
    } finally {
      db?.close();
    }
  }

  /**
   * Replaces the live database with a backup. A safety backup of the current
   * data is taken first; on failure the previous file is put back.
   */
  async restore(file: string): Promise<Database> {
    const check = BackupService.validate(file);
    if (!check.ok) throw new AppError("BUSINESS_RULE", check.reason);
    await this.create("pre-restore");
    // Keep the backup catalogue: the restored file does not know about newer backups.
    const catalogue = await this.core.orm.select().from(t.backups);
    const live = this.paths.dataFile;
    const rollback = `${live}.rollback-${Date.now()}`;
    this.core.db.checkpoint();
    this.core.db.close();
    for (const suffix of ["-wal", "-shm"]) {
      if (existsSync(live + suffix)) unlinkSync(live + suffix);
    }
    renameSync(live, rollback);
    try {
      copyFileSync(file, live);
      const db = new Database(live);
      db.migrate();
      if (!db.integrityOk()) throw new Error("integrity");
      unlinkSync(rollback);
      this.core.replaceDatabase(db);
      for (const row of catalogue) await db.orm.insert(t.backups).values(row).onConflictDoNothing();
      return db;
    } catch (error) {
      if (existsSync(live)) unlinkSync(live);
      renameSync(rollback, live);
      const db = new Database(live);
      this.core.replaceDatabase(db);
      throw error instanceof AppError ? error : new AppError("BUSINESS_RULE", "backup.err.restore");
    }
  }

  static displayName(path: string): string {
    return basename(path);
  }
}
