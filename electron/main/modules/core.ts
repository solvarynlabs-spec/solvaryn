import { z } from "zod";
import { and, asc, desc, eq, gte, isNull, like, lte, ne, or, sql } from "drizzle-orm";
import * as t from "../db/schema";
import { method, noInput, type MethodMap, type Router } from "../core/router";
import { AppError } from "../core/errors";
import { hashPassword, newId, verifyPassword } from "../core/crypto";
import type { Context, Core, SessionUser } from "../core/core";
import { BUILT_IN_ROLES, expandPermissions } from "../../../shared/roles";
import { ALL_PERMISSIONS, MODULES, MODULE_IDS, type ModuleId } from "../../../shared/modules";
import { DEFAULT_SETTINGS, preferencesSchema, settingsSchema, type UserPreferences } from "../../../shared/settings";
import { parseLicenseText, type SignedLicense } from "../../../shared/license";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

export const passwordSchema = z
  .string()
  .min(8, "password.min")
  .max(128)
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), "password.weak");

const emailSchema = z.string().trim().toLowerCase().pipe(z.email("email")).pipe(z.string().max(160));

async function loadSessionUser(core: Core, userId: string): Promise<SessionUser> {
  const row = await core.orm
    .select({ user: t.users, role: t.roles })
    .from(t.users)
    .innerJoin(t.roles, eq(t.users.roleId, t.roles.id))
    .where(eq(t.users.id, userId))
    .get();
  if (!row) throw new AppError("NOT_FOUND");
  return {
    id: row.user.id,
    email: row.user.email,
    displayName: row.user.displayName,
    roleId: row.role.id,
    roleCode: row.role.code,
    permissions: expandPermissions(JSON.parse(row.role.permissions) as string[]),
    mustChangePassword: row.user.mustChangePassword,
  };
}

async function seedRoles(ctx: Context): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const role of BUILT_IN_ROLES) {
    const id = newId();
    ids.set(role.code, id);
    await ctx.orm.insert(t.roles).values({
      id,
      code: role.code,
      name: role.code,
      builtIn: true,
      permissions: JSON.stringify(role.permissions),
    });
  }
  return ids;
}

async function seedReferenceData(ctx: Context): Promise<void> {
  // Algerian VAT rates (configurable afterwards).
  const rates = [
    { name: "TVA 19 %", rate: 1900, isDefault: true },
    { name: "TVA 9 %", rate: 900, isDefault: false },
    { name: "Exonéré 0 %", rate: 0, isDefault: false },
  ];
  for (const r of rates) await ctx.orm.insert(t.taxRates).values({ id: newId(), ...r });
  await ctx.orm.insert(t.warehouses).values({ id: newId(), code: "DEP-01", name: "Dépôt principal", isDefault: true });
  const stages = [
    { name: "Qualification", position: 1, probability: 10 },
    { name: "Proposition", position: 2, probability: 40 },
    { name: "Négociation", position: 3, probability: 70 },
    { name: "Signature", position: 4, probability: 90 },
  ];
  for (const s of stages) await ctx.orm.insert(t.pipelineStages).values({ id: newId(), ...s });
  const leaveTypes = [
    { name: "Congé annuel", daysPerYear: 30, paid: true },
    { name: "Maladie", daysPerYear: 0, paid: true },
    { name: "Sans solde", daysPerYear: 0, paid: false },
  ];
  for (const l of leaveTypes) await ctx.orm.insert(t.leaveTypes).values({ id: newId(), ...l });
  await ctx.orm.insert(t.financeAccounts).values({ id: newId(), name: "Caisse", kind: "cash", openingBalance: 0 });
  const categories = [
    { name: "Ventes", kind: "income" },
    { name: "Autres produits", kind: "income" },
    { name: "Achats", kind: "expense" },
    { name: "Salaires", kind: "expense" },
    { name: "Charges sociales", kind: "expense" },
    { name: "Loyer", kind: "expense" },
    { name: "Services", kind: "expense" },
  ];
  for (const c of categories) await ctx.orm.insert(t.financeCategories).values({ id: newId(), ...c });
}

async function countActiveUsers(ctx: Context): Promise<number> {
  const row = await ctx.orm
    .select({ n: sql<number>`count(*)` })
    .from(t.users)
    .where(and(eq(t.users.active, true), isNull(t.users.deletedAt)))
    .get();
  return Number(row?.n ?? 0);
}

async function ensureOtherAdmin(ctx: Context, excludingUserId: string): Promise<void> {
  const row = await ctx.orm
    .select({ n: sql<number>`count(*)` })
    .from(t.users)
    .innerJoin(t.roles, eq(t.users.roleId, t.roles.id))
    .where(and(eq(t.roles.code, "admin"), eq(t.users.active, true), isNull(t.users.deletedAt), ne(t.users.id, excludingUserId)))
    .get();
  if (Number(row?.n ?? 0) === 0) throw new AppError("BUSINESS_RULE", "users.err.lastAdmin");
}

export function coreMethods(router: Router): MethodMap {
  const companySchema = z.object({
    name: z.string().trim().min(2).max(160),
    legalForm: z.string().max(40).optional().nullable(),
    capital: z.number().int().min(0).optional().nullable(),
    address: z.string().max(300).optional().nullable(),
    city: z.string().max(80).optional().nullable(),
    phone: z.string().max(40).optional().nullable(),
    email: z.string().max(160).optional().nullable(),
    website: z.string().max(160).optional().nullable(),
    rc: z.string().max(40).optional().nullable(),
    nif: z.string().max(40).optional().nullable(),
    nis: z.string().max(40).optional().nullable(),
    ai: z.string().max(40).optional().nullable(),
    bankAccount: z.string().max(60).optional().nullable(),
  });

  return {
    /* ------------------------------ App ------------------------------ */
    "app.bootstrap": method({
      public: true,
      allowLocked: true,
      input: noInput,
      handler: async (ctx) => {
        const core = ctx.core;
        const setUp = await core.isSetUp();
        const license = await core.licenseState();
        const company = setUp ? await core.orm.select().from(t.company).get() : null;
        const settings = await core.getSettings();
        let preferences: UserPreferences = {};
        if (router.session) {
          const u = await core.orm.select({ p: t.users.preferences }).from(t.users).where(eq(t.users.id, router.session.user.id)).get();
          preferences = u ? (JSON.parse(u.p) as UserPreferences) : {};
        }
        return {
          product: core.product,
          needsSetup: !setUp,
          company,
          settings,
          license,
          activeModules: core.activeModules(),
          session: router.session
            ? { user: router.session.user, locked: router.session.locked, preferences }
            : null,
        };
      },
    }),

    /* ------------------------------ Auth ----------------------------- */
    "auth.setup": method({
      public: true,
      mutates: true,
      allowReadOnly: true,
      input: z.object({
        companyName: z.string().trim().min(2).max(160),
        adminName: z.string().trim().min(2).max(80),
        email: emailSchema,
        password: passwordSchema,
        locale: z.enum(["fr", "en", "ar"]).default("fr"),
        currency: z.string().regex(/^[A-Z]{3}$/).default("DZD"),
      }),
      handler: async (ctx, input) => {
        if (await ctx.core.isSetUp()) throw new AppError("SETUP_DONE");
        await ctx.orm.insert(t.company).values({ id: newId(), name: input.companyName });
        const roleIds = await seedRoles(ctx);
        const userId = newId();
        await ctx.orm.insert(t.users).values({
          id: userId,
          email: input.email,
          displayName: input.adminName,
          passwordHash: await hashPassword(input.password),
          roleId: roleIds.get("admin")!,
          lastLoginAt: ctx.nowIso(),
        });
        await seedReferenceData(ctx);
        await ctx.core.saveSettings({ locale: input.locale, currency: input.currency });
        await ctx.core.setInternal("trialStartedAt", ctx.nowIso());
        ctx.core.invalidate();
        await ctx.core.syncModuleVersions();
        await ctx.core.refreshModules();
        const user = await loadSessionUser(ctx.core, userId);
        router.session = { user, locked: false, lastActivity: Date.now() };
        await ctx.core.audit(user, "auth.setup", "company");
        return { user };
      },
    }),

    "auth.login": method({
      // Not transactional on purpose: failed-attempt counters must persist
      // even though the call ends with an error.
      public: true,
      input: z.object({ email: z.string().trim().toLowerCase().max(160), password: z.string().min(1).max(128) }),
      handler: async (ctx, input) => {
        const row = await ctx.orm
          .select()
          .from(t.users)
          .where(and(eq(t.users.email, input.email), isNull(t.users.deletedAt)))
          .get();
        const now = ctx.core.now();
        if (!row) {
          // Same work factor whatever the outcome, to avoid user enumeration by timing.
          await verifyPassword(input.password, DUMMY_HASH);
          await ctx.core.audit(null, "auth.login.failed", "users", undefined, { email: input.email });
          throw new AppError("INVALID_CREDENTIALS", "login.error");
        }
        if (row.lockedUntil && new Date(row.lockedUntil) > now) {
          throw new AppError("ACCOUNT_LOCKED", "login.locked", { until: row.lockedUntil });
        }
        const valid = row.active && (await verifyPassword(input.password, row.passwordHash));
        if (!valid) {
          const attempts = row.failedAttempts + 1;
          await ctx.orm
            .update(t.users)
            .set({
              failedAttempts: attempts >= MAX_ATTEMPTS ? 0 : attempts,
              lockedUntil: attempts >= MAX_ATTEMPTS ? new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString() : null,
            })
            .where(eq(t.users.id, row.id));
          await ctx.core.audit(null, "auth.login.failed", "users", row.id, { email: input.email });
          throw new AppError("INVALID_CREDENTIALS", "login.error");
        }
        await ctx.orm
          .update(t.users)
          .set({ failedAttempts: 0, lockedUntil: null, lastLoginAt: now.toISOString() })
          .where(eq(t.users.id, row.id));
        const user = await loadSessionUser(ctx.core, row.id);
        router.session = { user, locked: false, lastActivity: Date.now() };
        await ctx.core.audit(user, "auth.login", "users", user.id);
        return { user };
      },
    }),

    "auth.logout": method({
      public: true,
      allowLocked: true,
      mutates: true,
      allowReadOnly: true,
      input: noInput,
      handler: async (ctx) => {
        if (router.session) await ctx.core.audit(router.session.user, "auth.logout", "users", router.session.user.id);
        router.session = null;
        return true;
      },
    }),

    "auth.lock": method({
      allowLocked: true,
      input: noInput,
      handler: async () => {
        if (router.session) router.session.locked = true;
        return true;
      },
    }),

    "auth.unlock": method({
      allowLocked: true,
      input: z.object({ password: z.string().min(1).max(128) }),
      handler: async (ctx, input) => {
        const session = router.session;
        if (!session) throw new AppError("UNAUTHENTICATED");
        const row = await ctx.orm.select().from(t.users).where(eq(t.users.id, session.user.id)).get();
        if (!row || !row.active || !(await verifyPassword(input.password, row.passwordHash))) {
          throw new AppError("INVALID_CREDENTIALS", "login.error");
        }
        session.locked = false;
        session.lastActivity = Date.now();
        return true;
      },
    }),

    "auth.activity": method({
      input: noInput,
      handler: async () => true,
    }),

    "auth.changePassword": method({
      mutates: true,
      allowReadOnly: true,
      input: z.object({ current: z.string().min(1).max(128), next: passwordSchema }),
      handler: async (ctx, input) => {
        const row = await ctx.orm.select().from(t.users).where(eq(t.users.id, ctx.userId!)).get();
        if (!row || !(await verifyPassword(input.current, row.passwordHash))) {
          throw new AppError("VALIDATION", "error.validation", { fields: { current: "password.current" } });
        }
        await ctx.orm
          .update(t.users)
          .set({ passwordHash: await hashPassword(input.next), mustChangePassword: false, updatedAt: ctx.nowIso() })
          .where(eq(t.users.id, row.id));
        if (router.session) router.session.user.mustChangePassword = false;
        await ctx.audit("auth.password.changed", "users", row.id);
        return true;
      },
    }),

    "auth.savePreferences": method({
      mutates: true,
      allowReadOnly: true,
      input: preferencesSchema,
      handler: async (ctx, input) => {
        const row = await ctx.orm.select({ p: t.users.preferences }).from(t.users).where(eq(t.users.id, ctx.userId!)).get();
        const next = { ...(row ? (JSON.parse(row.p) as UserPreferences) : {}), ...input };
        await ctx.orm.update(t.users).set({ preferences: JSON.stringify(next) }).where(eq(t.users.id, ctx.userId!));
        return next;
      },
    }),

    /* ------------------------------ Users ---------------------------- */
    "users.list": method({
      permission: "users.manage",
      input: noInput,
      handler: async (ctx) => {
        return ctx.orm
          .select({
            id: t.users.id,
            email: t.users.email,
            displayName: t.users.displayName,
            roleId: t.users.roleId,
            roleCode: t.roles.code,
            roleName: t.roles.name,
            active: t.users.active,
            lastLoginAt: t.users.lastLoginAt,
            lockedUntil: t.users.lockedUntil,
            createdAt: t.users.createdAt,
          })
          .from(t.users)
          .innerJoin(t.roles, eq(t.users.roleId, t.roles.id))
          .where(isNull(t.users.deletedAt))
          .orderBy(asc(t.users.displayName));
      },
    }),

    "users.save": method({
      permission: "users.manage",
      mutates: true,
      input: z.object({
        id: z.string().optional(),
        email: emailSchema,
        displayName: z.string().trim().min(2).max(80),
        roleId: z.string().min(1),
        active: z.boolean().default(true),
        password: passwordSchema.optional().or(z.literal("")),
        mustChangePassword: z.boolean().default(false),
      }),
      handler: async (ctx, input) => {
        const role = await ctx.orm.select().from(t.roles).where(eq(t.roles.id, input.roleId)).get();
        if (!role) throw new AppError("VALIDATION", "error.validation", { fields: { roleId: "required" } });
        const duplicate = await ctx.orm
          .select({ id: t.users.id })
          .from(t.users)
          .where(and(eq(t.users.email, input.email), input.id ? ne(t.users.id, input.id) : undefined))
          .get();
        if (duplicate) throw new AppError("VALIDATION", "error.validation", { fields: { email: "error.duplicate" } });

        if (!input.id) {
          if (!input.password) throw new AppError("VALIDATION", "error.validation", { fields: { password: "required" } });
          const license = await ctx.core.licenseState();
          if ((await countActiveUsers(ctx)) >= license.maxUsers) {
            throw new AppError("BUSINESS_RULE", "users.err.maxUsers", { max: license.maxUsers });
          }
          const id = newId();
          await ctx.orm.insert(t.users).values({
            id,
            email: input.email,
            displayName: input.displayName,
            roleId: input.roleId,
            active: input.active,
            mustChangePassword: input.mustChangePassword,
            passwordHash: await hashPassword(input.password),
            createdBy: ctx.userId,
          });
          await ctx.audit("users.create", "users", id, { email: input.email, role: role.code });
          return { id };
        }

        const existing = await ctx.orm.select().from(t.users).where(eq(t.users.id, input.id)).get();
        if (!existing) throw new AppError("NOT_FOUND");
        const existingRole = await ctx.orm.select().from(t.roles).where(eq(t.roles.id, existing.roleId)).get();
        if (existingRole?.code === "admin" && (role.code !== "admin" || !input.active)) {
          await ensureOtherAdmin(ctx, existing.id);
        }
        await ctx.orm
          .update(t.users)
          .set({
            email: input.email,
            displayName: input.displayName,
            roleId: input.roleId,
            active: input.active,
            mustChangePassword: input.mustChangePassword,
            ...(input.password ? { passwordHash: await hashPassword(input.password), failedAttempts: 0, lockedUntil: null } : {}),
            updatedAt: ctx.nowIso(),
          })
          .where(eq(t.users.id, input.id));
        await ctx.audit("users.update", "users", input.id, {
          email: input.email,
          role: role.code,
          active: input.active,
          passwordReset: Boolean(input.password),
        });
        return { id: input.id };
      },
    }),

    "users.delete": method({
      permission: "users.manage",
      mutates: true,
      input: z.object({ id: z.string() }),
      handler: async (ctx, input) => {
        if (input.id === ctx.userId) throw new AppError("BUSINESS_RULE", "users.err.self");
        await ensureOtherAdmin(ctx, input.id);
        await ctx.orm
          .update(t.users)
          .set({ deletedAt: ctx.nowIso(), active: false, email: sql`${t.users.email} || '#deleted-' || ${t.users.id}` })
          .where(eq(t.users.id, input.id));
        await ctx.audit("users.delete", "users", input.id);
        return true;
      },
    }),

    /* ------------------------------ Roles ---------------------------- */
    "roles.list": method({
      permission: "users.manage",
      input: noInput,
      handler: async (ctx) => {
        const rows = await ctx.orm.select().from(t.roles).where(isNull(t.roles.deletedAt)).orderBy(asc(t.roles.name));
        return rows.map((r) => ({ ...r, permissions: JSON.parse(r.permissions) as string[] }));
      },
    }),

    "roles.save": method({
      permission: "users.manage",
      mutates: true,
      input: z.object({
        id: z.string().optional(),
        name: z.string().trim().min(2).max(60),
        permissions: z.array(z.string()).max(200),
      }),
      handler: async (ctx, input) => {
        const unknown = input.permissions.filter((p) => !ALL_PERMISSIONS.includes(p));
        if (unknown.length) throw new AppError("VALIDATION", "error.validation", { fields: { permissions: "invalid" } });
        if (input.id) {
          const role = await ctx.orm.select().from(t.roles).where(eq(t.roles.id, input.id)).get();
          if (!role) throw new AppError("NOT_FOUND");
          if (role.code === "admin") throw new AppError("BUSINESS_RULE", "roles.err.admin");
          await ctx.orm
            .update(t.roles)
            .set({ name: input.name, permissions: JSON.stringify(input.permissions), updatedAt: ctx.nowIso() })
            .where(eq(t.roles.id, input.id));
          // Refresh the current session if its role changed.
          if (router.session?.user.roleId === input.id) {
            router.session.user = await loadSessionUser(ctx.core, router.session.user.id);
          }
          await ctx.audit("roles.update", "roles", input.id, { permissions: input.permissions });
          return { id: input.id };
        }
        const id = newId();
        await ctx.orm.insert(t.roles).values({
          id,
          code: `custom-${id.slice(0, 8)}`,
          name: input.name,
          builtIn: false,
          permissions: JSON.stringify(input.permissions),
          createdBy: ctx.userId,
        });
        await ctx.audit("roles.create", "roles", id, { permissions: input.permissions });
        return { id };
      },
    }),

    "roles.delete": method({
      permission: "users.manage",
      mutates: true,
      input: z.object({ id: z.string() }),
      handler: async (ctx, input) => {
        const role = await ctx.orm.select().from(t.roles).where(eq(t.roles.id, input.id)).get();
        if (!role) throw new AppError("NOT_FOUND");
        if (role.builtIn) throw new AppError("BUSINESS_RULE", "roles.err.builtIn");
        const used = await ctx.orm
          .select({ id: t.users.id })
          .from(t.users)
          .where(and(eq(t.users.roleId, input.id), isNull(t.users.deletedAt)))
          .get();
        if (used) throw new AppError("BUSINESS_RULE", "roles.err.inUse");
        await ctx.orm.update(t.roles).set({ deletedAt: ctx.nowIso(), code: `${role.code}#deleted` }).where(eq(t.roles.id, input.id));
        await ctx.audit("roles.delete", "roles", input.id);
        return true;
      },
    }),

    /* ---------------------------- Company ---------------------------- */
    "company.get": method({
      input: noInput,
      handler: async (ctx) => ctx.orm.select().from(t.company).get(),
    }),

    "company.save": method({
      permission: "settings.write",
      mutates: true,
      input: companySchema.extend({ logo: z.string().max(400_000).optional().nullable() }),
      handler: async (ctx, input) => {
        if (input.logo && !/^data:image\/(png|jpeg|svg\+xml|webp);base64,[A-Za-z0-9+/=]+$/.test(input.logo)) {
          throw new AppError("VALIDATION", "error.validation", { fields: { logo: "invalid" } });
        }
        const row = await ctx.orm.select().from(t.company).get();
        if (!row) throw new AppError("NOT_FOUND");
        await ctx.orm.update(t.company).set({ ...input, updatedAt: ctx.nowIso() }).where(eq(t.company.id, row.id));
        await ctx.audit("company.update", "company", row.id);
        return true;
      },
    }),

    /* ---------------------------- Settings --------------------------- */
    "settings.get": method({
      input: noInput,
      handler: async (ctx) => ctx.core.getSettings(),
    }),

    "settings.save": method({
      permission: "settings.write",
      mutates: true,
      allowReadOnly: true,
      input: settingsSchema.partial(),
      handler: async (ctx, input) => {
        const saved = await ctx.core.saveSettings(input);
        await ctx.audit("settings.update", "settings", undefined, Object.keys(input));
        return saved;
      },
    }),

    "settings.resetPayroll": method({
      permission: "settings.write",
      mutates: true,
      input: noInput,
      handler: async (ctx) => ctx.core.saveSettings({ payroll: DEFAULT_SETTINGS.payroll }),
    }),

    /* ----------------------------- Audit ----------------------------- */
    "audit.list": method({
      permission: "audit.read",
      input: z.object({
        search: z.string().max(100).default(""),
        from: z.string().max(10).default(""),
        to: z.string().max(10).default(""),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(10).max(200).default(50),
      }),
      handler: async (ctx, input) => {
        const conditions = [];
        if (input.search) {
          const q = `%${input.search}%`;
          conditions.push(or(like(t.auditLog.action, q), like(t.auditLog.userName, q), like(t.auditLog.entity, q), like(t.auditLog.details, q)));
        }
        if (input.from) conditions.push(gte(t.auditLog.at, input.from));
        if (input.to) conditions.push(lte(t.auditLog.at, `${input.to}T23:59:59.999Z`));
        const where = conditions.length ? and(...conditions) : undefined;
        const total = await ctx.orm.select({ n: sql<number>`count(*)` }).from(t.auditLog).where(where).get();
        const rows = await ctx.orm
          .select()
          .from(t.auditLog)
          .where(where)
          .orderBy(desc(t.auditLog.id))
          .limit(input.pageSize)
          .offset((input.page - 1) * input.pageSize);
        return { rows, total: Number(total?.n ?? 0) };
      },
    }),

    /* ------------------------- Notifications ------------------------- */
    "notifications.list": method({
      input: noInput,
      handler: async (ctx) => ctx.core.listNotifications(ctx.user!),
    }),

    "notifications.markRead": method({
      mutates: true,
      allowReadOnly: true,
      input: z.object({ ids: z.array(z.string()).max(500).or(z.literal("all")) }),
      handler: async (ctx, input) => {
        await ctx.core.markNotificationsRead(input.ids);
        return true;
      },
    }),

    /* ----------------------------- License --------------------------- */
    "license.state": method({
      input: noInput,
      allowLocked: true,
      handler: async (ctx) => ctx.core.licenseState(),
    }),

    "license.activate": method({
      permission: "license.manage",
      mutates: true,
      allowReadOnly: true,
      input: z.object({ license: z.string().min(10).max(20000) }),
      handler: async (ctx, input) => {
        let signed: SignedLicense;
        try {
          signed = parseLicenseText(input.license);
        } catch {
          throw new AppError("LICENSE_INVALID", "license.err.format");
        }
        const state = await ctx.core.activateLicense(signed);
        await ctx.core.syncModuleVersions();
        await ctx.core.refreshModules();
        await ctx.audit("license.activate", "licenses", state.licenseId ?? undefined, { kind: state.kind, modules: state.modules });
        return state;
      },
    }),

    "license.deactivate": method({
      permission: "license.manage",
      mutates: true,
      allowReadOnly: true,
      input: noInput,
      handler: async (ctx) => {
        await ctx.core.deactivateLicense();
        await ctx.core.refreshModules();
        await ctx.audit("license.deactivate", "licenses");
        return ctx.core.licenseState();
      },
    }),

    /* ----------------------------- Modules --------------------------- */
    "modules.list": method({
      input: noInput,
      handler: async (ctx) => {
        const license = await ctx.core.licenseState();
        const states = await ctx.core.moduleStates();
        const active = ctx.core.activeModules();
        return MODULE_IDS.map((id) => {
          const m = MODULES[id];
          const state = states.find((s) => s.moduleId === id);
          return {
            id,
            version: m.version,
            installedVersion: state?.installedVersion ?? null,
            required: Boolean(m.required),
            dependsOn: m.dependsOn,
            integratesWith: m.integratesWith,
            shipped: ctx.core.product.shippedModules.includes(id),
            licensed: license.modules.includes(id),
            enabled: state ? state.enabled : true,
            active: active.includes(id),
          };
        });
      },
    }),

    "modules.setEnabled": method({
      permission: "modules.manage",
      mutates: true,
      input: z.object({ moduleId: z.enum(MODULE_IDS), enabled: z.boolean() }),
      handler: async (ctx, input) => {
        if (!input.enabled) {
          const active = ctx.core.activeModules();
          const dependents = MODULE_IDS.filter((id) => active.includes(id) && MODULES[id].dependsOn.includes(input.moduleId));
          if (dependents.length) throw new AppError("BUSINESS_RULE", "modules.err.dependents", { dependents });
        }
        const active = await ctx.core.setModuleEnabled(input.moduleId as ModuleId, input.enabled);
        await ctx.audit(input.enabled ? "modules.enable" : "modules.disable", "modules", input.moduleId);
        return active;
      },
    }),
  };
}

// Pre-computed hash of a random string, used to equalise login timing.
const DUMMY_HASH =
  "scrypt$32768$8$1$c29sdmFyeW4tZHVtbXktc2FsdA==$" + Buffer.alloc(64, 7).toString("base64");
