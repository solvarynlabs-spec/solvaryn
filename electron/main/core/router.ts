import { z, type ZodType } from "zod";
import type { ModuleId } from "../../../shared/modules";
import { AppError, serializeError, type SerializedError } from "./errors";
import { Context, type Core, type SessionUser } from "./core";

export interface MethodDef<I = unknown, O = unknown> {
  /** The method is available only if one of these modules is active. */
  module?: ModuleId | ModuleId[];
  /** Required permission (array = any of). */
  permission?: string | string[];
  /** No authenticated session required. */
  public?: boolean;
  /** Callable while the session is locked. */
  allowLocked?: boolean;
  /** Writes data: runs in a transaction and is refused when the license is read-only. */
  mutates?: boolean;
  /** Mutation still allowed with a read-only license (license activation, backups…). */
  allowReadOnly?: boolean;
  input: ZodType<I>;
  handler: (ctx: Context, input: I) => Promise<O>;
}

export function method<I, O>(def: MethodDef<I, O>): MethodDef<I, O> {
  return def;
}

export const noInput = z.object({}).strict().optional().default({});

export type MethodMap = Record<string, MethodDef<any, any>>;

export interface SessionState {
  user: SessionUser;
  locked: boolean;
  lastActivity: number;
}

export type RpcResult = { ok: true; data: unknown } | { ok: false; error: SerializedError };

/**
 * Single entry point for every renderer request. Enforces, in order:
 * method allowlist → module activation → session → lock → permission →
 * license read-only → input validation → serialised transactional execution.
 */
export class Router {
  private methods: MethodMap = {};
  session: SessionState | null = null;

  constructor(
    private readonly core: Core,
    private readonly logger: (msg: string, err?: unknown) => void = () => undefined,
  ) {}

  register(methods: MethodMap): void {
    for (const [name, def] of Object.entries(methods)) {
      if (this.methods[name]) throw new Error(`Duplicate IPC method ${name}`);
      this.methods[name] = def;
    }
  }

  has(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.methods, name);
  }

  list(): string[] {
    return Object.keys(this.methods);
  }

  async dispatch(name: unknown, payload: unknown): Promise<RpcResult> {
    try {
      if (typeof name !== "string" || !this.has(name)) throw new AppError("NOT_FOUND", "error.unknownMethod");
      const def = this.methods[name];
      const data = await this.core.mutex.run(() => this.execute(def, payload));
      return { ok: true, data };
    } catch (error) {
      const serialized = serializeError(error);
      if (serialized.code === "INTERNAL") this.logger(`IPC ${String(name)} failed`, error);
      return { ok: false, error: serialized };
    }
  }

  private async execute(def: MethodDef<any, any>, payload: unknown): Promise<unknown> {
    if (def.module) {
      const modules = Array.isArray(def.module) ? def.module : [def.module];
      const active = this.core.activeModules();
      if (!modules.some((m) => active.includes(m))) throw new AppError("MODULE_INACTIVE", "error.moduleInactive");
    }

    let user: SessionUser | null = null;
    if (!def.public) {
      if (!this.session) throw new AppError("UNAUTHENTICATED", "error.unauthenticated");
      const settings = await this.core.getSettings();
      const idleMs = Date.now() - this.session.lastActivity;
      if (settings.autoLockMinutes > 0 && idleMs > settings.autoLockMinutes * 60_000) this.session.locked = true;
      if (this.session.locked && !def.allowLocked) throw new AppError("SESSION_LOCKED", "error.locked");
      if (!this.session.locked) this.session.lastActivity = Date.now();
      user = this.session.user;
    } else if (this.session && !this.session.locked) {
      user = this.session.user;
    }

    const ctx = new Context(this.core, user);
    if (def.permission) {
      const perms = Array.isArray(def.permission) ? def.permission : [def.permission];
      if (!perms.some((p) => ctx.can(p))) throw new AppError("FORBIDDEN", "error.forbidden", { permission: perms[0] });
    }

    if (def.mutates && !def.allowReadOnly) {
      const license = await this.core.licenseState();
      if (license.readOnly) throw new AppError("LICENSE_READ_ONLY", "error.licenseReadOnly");
    }

    const parsed = def.input.safeParse(payload ?? {});
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".") || "_";
        if (!fields[key]) fields[key] = issue.message;
      }
      throw new AppError("VALIDATION", "error.validation", { fields });
    }

    if (def.mutates) {
      return this.core.db.transaction(() => def.handler(ctx, parsed.data));
    }
    return def.handler(ctx, parsed.data);
  }

  /** For background jobs: run with system privileges under the mutex. */
  runSystem<T>(fn: (ctx: Context) => Promise<T>, transactional = true): Promise<T> {
    return this.core.mutex.run(async () => {
      const ctx = new Context(this.core, null);
      return transactional ? this.core.db.transaction(() => fn(ctx)) : fn(ctx);
    });
  }

  /** Test helper: call a method as a given user, bypassing the session. */
  async callAs(user: SessionUser | null, name: string, payload?: unknown): Promise<unknown> {
    const saved = this.session;
    this.session = user ? { user, locked: false, lastActivity: Date.now() } : null;
    try {
      const result = await this.dispatch(name, payload);
      if (!result.ok) throw new AppError(result.error.code, result.error.message, result.error.details);
      return result.data;
    } finally {
      this.session = saved;
    }
  }
}
