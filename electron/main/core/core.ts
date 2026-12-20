/**
 * Solvaryn Core SDK (main process).
 *
 * Provides every module with: database access, settings, licensing, module
 * activation, authentication context, audit trail, notifications, document
 * numbering, an inter-module event bus and the sync outbox.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import * as t from "../db/schema";
import { MODULES, MODULE_IDS, resolveActiveModules, type ModuleId } from "../../../shared/modules";
import { DEFAULT_SETTINGS, settingsSchema, type AppSettings } from "../../../shared/settings";
import { canonicalJson, encodeLicenseKey, TRIAL_DAYS, type LicenseState, type SignedLicense } from "../../../shared/license";
import { hasPermission } from "../../../shared/roles";
import { AppError } from "./errors";
import { machineId, newId, verifyEd25519 } from "./crypto";

export interface ProductInfo {
  productId: string;
  productName: string;
  version: string;
  shippedModules: ModuleId[];
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  roleId: string;
  roleCode: string;
  permissions: string[];
  mustChangePassword: boolean;
}

/* ------------------------------------------------------------------ */
/* Mutex: serialises all database work coming from IPC and jobs.       */
/* ------------------------------------------------------------------ */

export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => undefined);
    return next;
  }
}

/* ------------------------------------------------------------------ */
/* Event bus for inter-module communication                            */
/* ------------------------------------------------------------------ */

export interface CoreEvents {
  "pos.sale.completed": { saleId: string; warehouseId: string | null };
  "pos.sale.refunded": { saleId: string; refundId: string; warehouseId: string | null };
  "pos.session.closed": { sessionId: string };
  "invoice.issued": { invoiceId: string };
  "invoice.cancelled": { invoiceId: string };
  "invoice.payment.recorded": { invoiceId: string; paymentId: string; accountId: string | null };
  "payroll.run.paid": { payRunId: string; accountId: string };
}

type Handler<K extends keyof CoreEvents> = (ctx: Context, payload: CoreEvents[K]) => Promise<void>;

interface Subscription {
  module: ModuleId;
  /** Module that publishes the event: the integration is active only if both are. */
  from: ModuleId;
  handler: Handler<never>;
}

export class EventBus {
  private subs = new Map<string, Subscription[]>();

  on<K extends keyof CoreEvents>(event: K, module: ModuleId, from: ModuleId, handler: Handler<K>): void {
    const list = this.subs.get(event) ?? [];
    list.push({ module, from, handler: handler as Handler<never> });
    this.subs.set(event, list);
  }

  /** Runs subscribers synchronously inside the caller's transaction. */
  async emit<K extends keyof CoreEvents>(ctx: Context, event: K, payload: CoreEvents[K]): Promise<void> {
    const active = ctx.core.activeModules();
    for (const sub of this.subs.get(event) ?? []) {
      if (active.includes(sub.module) && active.includes(sub.from)) {
        await (sub.handler as Handler<K>)(ctx, payload);
      }
    }
  }
}

/* ------------------------------------------------------------------ */
/* Core                                                                */
/* ------------------------------------------------------------------ */

export interface CoreOptions {
  publicKeyPem: string;
  now?: () => Date;
  onNotification?: (n: { title: string; body: string; level: string }) => void;
}

export class Core {
  readonly mutex = new Mutex();
  readonly events = new EventBus();
  private settingsCache: AppSettings | null = null;
  private licenseCache: LicenseState | null = null;
  private activeCache: ModuleId[] | null = null;
  readonly machine = machineId();

  constructor(
    public db: Database,
    readonly product: ProductInfo,
    private readonly options: CoreOptions,
  ) {}

  now(): Date {
    return this.options.now ? this.options.now() : new Date();
  }

  get orm() {
    return this.db.orm;
  }

  /** Called after a restore: swap the database and drop caches. */
  replaceDatabase(db: Database): void {
    this.db = db;
    this.invalidate();
  }

  /** Drops cached settings and license state. Active modules are recomputed by refreshModules(). */
  invalidate(): void {
    this.settingsCache = null;
    this.licenseCache = null;
  }

  /* ----------------------------- Settings ----------------------------- */

  async getSettings(): Promise<AppSettings> {
    if (this.settingsCache) return this.settingsCache;
    const rows = await this.orm.select().from(t.settings);
    const stored: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        stored[row.key] = JSON.parse(row.value);
      } catch {
        /* ignore corrupt value, default applies */
      }
    }
    const merged = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key in stored) merged[key] = stored[key];
    }
    const parsed = settingsSchema.safeParse(merged);
    this.settingsCache = parsed.success ? parsed.data : DEFAULT_SETTINGS;
    return this.settingsCache;
  }

  async saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings();
    const next = settingsSchema.parse({ ...current, ...patch });
    for (const key of Object.keys(patch) as (keyof AppSettings)[]) {
      const value = JSON.stringify(next[key]);
      await this.orm
        .insert(t.settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: t.settings.key, set: { value, updatedAt: this.now().toISOString() } });
    }
    this.settingsCache = next;
    return next;
  }

  /** Internal (non user-facing) key/value state. */
  async getInternal(key: string): Promise<string | null> {
    const row = await this.orm.select().from(t.settings).where(eq(t.settings.key, `_${key}`)).get();
    return row ? (JSON.parse(row.value) as string) : null;
  }

  async setInternal(key: string, value: string | null): Promise<void> {
    const k = `_${key}`;
    if (value === null) {
      await this.orm.delete(t.settings).where(eq(t.settings.key, k));
      return;
    }
    const v = JSON.stringify(value);
    await this.orm
      .insert(t.settings)
      .values({ key: k, value: v })
      .onConflictDoUpdate({ target: t.settings.key, set: { value: v } });
  }

  async isSetUp(): Promise<boolean> {
    const row = await this.orm.select({ id: t.company.id }).from(t.company).get();
    return Boolean(row);
  }

  /* ------------------------------ License ----------------------------- */

  verifyLicense(signed: SignedLicense): { ok: true } | { ok: false; reason: string } {
    if (!signed?.payload || typeof signed.signature !== "string") return { ok: false, reason: "license.err.format" };
    const p = signed.payload;
    if (p.v !== 1) return { ok: false, reason: "license.err.format" };
    // publicKeyPem may hold several PEM blocks: the offline vendor key and the online order-server key.
    const keys = this.options.publicKeyPem.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) ?? [];
    if (!keys.some((key) => verifyEd25519(key, canonicalJson(p), signed.signature))) {
      return { ok: false, reason: "license.err.signature" };
    }
    if (p.productId !== this.product.productId && p.productId !== "bundle") {
      return { ok: false, reason: "license.err.product" };
    }
    if (p.machineId && p.machineId !== this.machine) return { ok: false, reason: "license.err.machine" };
    if (!Array.isArray(p.modules) || p.modules.some((m) => !(MODULE_IDS as readonly string[]).includes(m))) {
      return { ok: false, reason: "license.err.format" };
    }
    return { ok: true };
  }

  async licenseState(): Promise<LicenseState> {
    if (this.licenseCache) return this.licenseCache;
    const now = this.now();
    const base = { machineId: this.machine };

    // Clock-rollback protection: remember the latest time seen.
    const lastSeen = await this.getInternal("lastSeenAt");
    const clockRolledBack = lastSeen !== null && now.getTime() < new Date(lastSeen).getTime() - 36 * 3600_000;
    if (!clockRolledBack && (!lastSeen || now.toISOString() > lastSeen)) {
      await this.setInternal("lastSeenAt", now.toISOString());
    }

    const row = await this.orm
      .select()
      .from(t.licenses)
      .where(eq(t.licenses.active, true))
      .orderBy(desc(t.licenses.activatedAt))
      .get();

    let state: LicenseState;
    if (row) {
      let signed: SignedLicense | null = null;
      try {
        signed = JSON.parse(row.raw) as SignedLicense;
      } catch {
        signed = null;
      }
      const check = signed ? this.verifyLicense(signed) : { ok: false as const, reason: "license.err.format" };
      if (!signed || !check.ok) {
        state = {
          ...base,
          status: "invalid",
          kind: null,
          customer: null,
          licenseId: null,
          modules: [],
          expiresAt: null,
          daysLeft: null,
          maxUsers: 1,
          readOnly: true,
          reason: check.ok ? undefined : check.reason,
        };
      } else {
        const p = signed.payload;
        const expires = p.expiresAt ? new Date(p.expiresAt) : null;
        const daysLeft = expires ? Math.ceil((expires.getTime() - now.getTime()) / 86400000) : null;
        const expired = (expires !== null && expires.getTime() < now.getTime()) || clockRolledBack;
        state = {
          ...base,
          status: expired ? "expired" : p.kind === "trial" ? "trial" : "active",
          kind: p.kind,
          customer: p.customer,
          licenseId: p.licenseId,
          modules: p.modules,
          expiresAt: p.expiresAt,
          daysLeft,
          maxUsers: p.maxUsers,
          readOnly: expired,
          reason: clockRolledBack ? "license.err.clock" : undefined,
        };
      }
    } else {
      const started = await this.getInternal("trialStartedAt");
      if (!started) {
        state = {
          ...base,
          status: "missing",
          kind: null,
          customer: null,
          licenseId: null,
          modules: this.product.shippedModules,
          expiresAt: null,
          daysLeft: null,
          maxUsers: 1,
          readOnly: false,
        };
      } else {
        const expires = new Date(new Date(started).getTime() + TRIAL_DAYS * 86400000);
        const daysLeft = Math.ceil((expires.getTime() - now.getTime()) / 86400000);
        const expired = daysLeft <= 0 || clockRolledBack;
        state = {
          ...base,
          status: expired ? "expired" : "trial",
          kind: "trial",
          customer: null,
          licenseId: null,
          modules: this.product.shippedModules,
          expiresAt: expires.toISOString(),
          daysLeft: Math.max(0, daysLeft),
          maxUsers: 3,
          readOnly: expired,
          reason: clockRolledBack ? "license.err.clock" : undefined,
        };
      }
    }
    this.licenseCache = state;
    return state;
  }

  async activateLicense(signed: SignedLicense): Promise<LicenseState> {
    const check = this.verifyLicense(signed);
    if (!check.ok) throw new AppError("LICENSE_INVALID", check.reason);
    if (signed.payload.expiresAt && new Date(signed.payload.expiresAt) < this.now()) {
      throw new AppError("LICENSE_INVALID", "license.err.expired");
    }
    await this.orm.update(t.licenses).set({ active: false });
    await this.orm.insert(t.licenses).values({ id: newId(), raw: JSON.stringify(signed), active: true });
    this.invalidate();
    return this.licenseState();
  }

  async deactivateLicense(): Promise<void> {
    await this.orm.update(t.licenses).set({ active: false });
    this.invalidate();
  }

  /** The active, valid license as a compact SLV1- key (sent to the update server to prove entitlement), or null. */
  async activeLicenseKey(): Promise<string | null> {
    const row = await this.orm.select().from(t.licenses).where(eq(t.licenses.active, true)).orderBy(desc(t.licenses.activatedAt)).get();
    if (!row) return null;
    try {
      const signed = JSON.parse(row.raw) as SignedLicense;
      return this.verifyLicense(signed).ok ? encodeLicenseKey(signed) : null;
    } catch {
      return null;
    }
  }

  /* ------------------------------ Modules ----------------------------- */

  async refreshModules(): Promise<ModuleId[]> {
    const license = await this.licenseState();
    const states = await this.orm.select().from(t.moduleState);
    const deactivated = states.filter((s) => !s.enabled).map((s) => s.moduleId as ModuleId);
    const shipped = this.product.shippedModules;
    const licensed = license.status === "invalid" ? [] : license.modules.filter((m) => shipped.includes(m));
    this.activeCache = resolveActiveModules(shipped, licensed, deactivated);
    return this.activeCache;
  }

  activeModules(): ModuleId[] {
    return this.activeCache ?? ["core"];
  }

  async setModuleEnabled(moduleId: ModuleId, enabled: boolean): Promise<ModuleId[]> {
    if (MODULES[moduleId].required && !enabled) throw new AppError("BUSINESS_RULE", "modules.err.required");
    if (!this.product.shippedModules.includes(moduleId)) throw new AppError("MODULE_INACTIVE", "modules.err.notShipped");
    const license = await this.licenseState();
    if (enabled && !license.modules.includes(moduleId)) throw new AppError("LICENSE_INVALID", "modules.err.notLicensed");
    if (enabled) {
      const missing = MODULES[moduleId].dependsOn.filter((d) => !this.activeModules().includes(d));
      if (missing.length) throw new AppError("BUSINESS_RULE", "modules.err.dependency", { missing });
    }
    await this.orm
      .insert(t.moduleState)
      .values({ moduleId, enabled, installedVersion: MODULES[moduleId].version })
      .onConflictDoUpdate({ target: t.moduleState.moduleId, set: { enabled, updatedAt: this.now().toISOString() } });
    return this.refreshModules();
  }

  async moduleStates() {
    const rows = await this.orm.select().from(t.moduleState);
    return rows;
  }

  /** Records installed module versions (version upgrades are applied by migrations). */
  async syncModuleVersions(): Promise<void> {
    const rows = await this.orm.select().from(t.moduleState);
    const known = new Map(rows.map((r) => [r.moduleId, r]));
    for (const id of this.product.shippedModules) {
      const version = MODULES[id].version;
      const existing = known.get(id);
      if (!existing) {
        await this.orm.insert(t.moduleState).values({ moduleId: id, enabled: true, installedVersion: version });
      } else if (existing.installedVersion !== version) {
        await this.orm.update(t.moduleState).set({ installedVersion: version }).where(eq(t.moduleState.moduleId, id));
      }
    }
  }

  /* ---------------------------- Sequences ----------------------------- */

  async nextNumber(key: string, prefix: string, date = this.now()): Promise<string> {
    const year = date.getFullYear();
    const row = await this.orm
      .select()
      .from(t.sequences)
      .where(and(eq(t.sequences.key, key), eq(t.sequences.year, year)))
      .get();
    const value = row?.next ?? 1;
    if (row) {
      await this.orm
        .update(t.sequences)
        .set({ next: value + 1 })
        .where(and(eq(t.sequences.key, key), eq(t.sequences.year, year)));
    } else {
      await this.orm.insert(t.sequences).values({ key, year, next: 2 });
    }
    const p = prefix ? `${prefix}-` : "";
    return `${p}${year}-${String(value).padStart(5, "0")}`;
  }

  /* --------------------------- Notifications -------------------------- */

  async notify(input: {
    dedupeKey?: string;
    module: ModuleId;
    level?: "info" | "warning" | "danger" | "success";
    title: string;
    body: string;
    link?: string;
    permission?: string;
  }): Promise<boolean> {
    if (input.dedupeKey) {
      const existing = await this.orm
        .select({ id: t.notifications.id })
        .from(t.notifications)
        .where(eq(t.notifications.dedupeKey, input.dedupeKey))
        .get();
      if (existing) return false;
    }
    await this.orm.insert(t.notifications).values({
      id: newId(),
      dedupeKey: input.dedupeKey ?? null,
      module: input.module,
      level: input.level ?? "info",
      title: input.title,
      body: input.body,
      link: input.link ?? null,
      permission: input.permission ?? null,
    });
    this.options.onNotification?.({ title: input.title, body: input.body, level: input.level ?? "info" });
    return true;
  }

  async listNotifications(user: SessionUser, limit = 50) {
    const rows = await this.orm
      .select()
      .from(t.notifications)
      .orderBy(desc(t.notifications.createdAt))
      .limit(500);
    const active = this.activeModules();
    return rows
      .filter((n) => active.includes(n.module as ModuleId))
      .filter((n) => !n.permission || hasPermission(user.permissions, n.permission))
      .slice(0, limit);
  }

  async markNotificationsRead(ids: string[] | "all"): Promise<void> {
    const at = this.now().toISOString();
    if (ids === "all") {
      await this.orm.update(t.notifications).set({ readAt: at }).where(isNull(t.notifications.readAt));
    } else if (ids.length) {
      await this.orm.update(t.notifications).set({ readAt: at }).where(inArray(t.notifications.id, ids));
    }
  }

  /* ------------------------------- Audit ------------------------------ */

  async audit(user: SessionUser | null, action: string, entity?: string, entityId?: string, details?: unknown): Promise<void> {
    await this.orm.insert(t.auditLog).values({
      userId: user?.id ?? null,
      userName: user?.displayName ?? null,
      action,
      entity: entity ?? null,
      entityId: entityId ?? null,
      details: details === undefined ? null : JSON.stringify(details).slice(0, 4000),
    });
  }

  /* ------------------------------- Sync ------------------------------- */

  async recordChange(entity: string, entityId: string, operation: "insert" | "update" | "delete", payload?: unknown) {
    const settings = await this.getSettings();
    if (!settings.syncEnabled) return;
    await this.orm.insert(t.syncOutbox).values({
      entity,
      entityId,
      operation,
      payload: payload === undefined ? null : JSON.stringify(payload),
    });
  }

  async pendingSyncCount(): Promise<number> {
    const row = await this.orm
      .select({ n: sql<number>`count(*)` })
      .from(t.syncOutbox)
      .where(eq(t.syncOutbox.status, "pending"))
      .get();
    return Number(row?.n ?? 0);
  }
}

/* ------------------------------------------------------------------ */
/* Request context                                                     */
/* ------------------------------------------------------------------ */

export class Context {
  constructor(
    readonly core: Core,
    readonly user: SessionUser | null,
  ) {}

  get orm() {
    return this.core.orm;
  }

  get db() {
    return this.core.db;
  }

  get userId(): string | null {
    return this.user?.id ?? null;
  }

  can(permission: string): boolean {
    return Boolean(this.user && hasPermission(this.user.permissions, permission));
  }

  require(permission: string): void {
    if (!this.user) throw new AppError("UNAUTHENTICATED");
    if (!this.can(permission)) throw new AppError("FORBIDDEN", "error.forbidden", { permission });
  }

  isActive(module: ModuleId): boolean {
    return this.core.activeModules().includes(module);
  }

  requireModule(module: ModuleId): void {
    if (!this.isActive(module)) throw new AppError("MODULE_INACTIVE", "error.moduleInactive", { module });
  }

  audit(action: string, entity?: string, entityId?: string, details?: unknown): Promise<void> {
    return this.core.audit(this.user, action, entity, entityId, details);
  }

  emit<K extends keyof CoreEvents>(event: K, payload: CoreEvents[K]): Promise<void> {
    return this.core.events.emit(this, event, payload);
  }

  nowIso(): string {
    return this.core.now().toISOString();
  }
}
