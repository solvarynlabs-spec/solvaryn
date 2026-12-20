import { z } from "zod";
import { getTableColumns, getTableName, eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import * as t from "../db/schema";
import {
  CUSTOMER_MODULES,
  RESOURCES,
  RESOURCE_IDS,
  resourceSchema,
  type FieldDef,
  type ResourceDef,
  type ResourceId,
} from "../../../shared/resources";
import { AppError } from "./errors";
import { newId } from "./crypto";
import type { Context } from "./core";
import { method, type MethodMap } from "./router";

export const RESOURCE_TABLES: Record<ResourceId, SQLiteTable> = {
  tax_rates: t.taxRates,
  categories: t.categories,
  products: t.products,
  warehouses: t.warehouses,
  suppliers: t.suppliers,
  customers: t.customers,
  leads: t.leads,
  pipeline_stages: t.pipelineStages,
  opportunities: t.opportunities,
  activities: t.activities,
  departments: t.departments,
  employees: t.employees,
  leave_types: t.leaveTypes,
  leave_requests: t.leaveRequests,
  finance_accounts: t.financeAccounts,
  finance_categories: t.financeCategories,
  finance_transactions: t.financeTransactions,
  patients: t.patients,
  practitioners: t.practitioners,
  appointments: t.appointments,
  visits: t.visits,
  prescriptions: t.prescriptions,
  certificates: t.certificates,
  dental_acts: t.dentalActs,
  dental_treatments: t.dentalTreatments,
  medicine_lots: t.medicineLots,
  pharmacy_prescriptions: t.pharmacyPrescriptions,
  animals: t.animals,
  vet_visits: t.vetVisits,
  vaccinations: t.vaccinations,
  lab_tests: t.labTests,
  lab_requests: t.labRequests,
  lab_results: t.labResults,
  physio_plans: t.physioPlans,
  physio_sessions: t.physioSessions,
};

/** SQL expressions for virtual columns. `r` is the alias of the resource table. */
const VIRTUAL_SQL: Partial<Record<ResourceId, Record<string, string>>> = {
  categories: {
    productCount: "(SELECT count(*) FROM products p WHERE p.category_id = r.id AND p.deleted_at IS NULL)",
  },
  products: {
    stockQty: "(SELECT coalesce(sum(sl.quantity), 0) FROM stock_levels sl WHERE sl.product_id = r.id)",
    priceTtc: "(r.price + CAST(round(r.price * coalesce((SELECT tr.rate FROM tax_rates tr WHERE tr.id = r.tax_rate_id), 0) / 10000.0) AS INTEGER))",
  },
  warehouses: {
    stockValue:
      "(SELECT CAST(coalesce(sum(sl.quantity * coalesce(p.cost, 0)), 0) AS INTEGER) FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE sl.warehouse_id = r.id)",
  },
  customers: {
    balance:
      "(SELECT coalesce(sum(CASE WHEN i.kind = 'credit_note' THEN -(i.total - i.paid) ELSE i.total - i.paid END), 0) FROM invoices i WHERE i.customer_id = r.id AND i.deleted_at IS NULL AND i.kind IN ('invoice','credit_note') AND i.status IN ('issued','partial'))",
  },
  departments: {
    headcount: "(SELECT count(*) FROM employees e WHERE e.department_id = r.id AND e.deleted_at IS NULL AND e.status = 'active')",
  },
  employees: {
    fullName: "(r.last_name || ' ' || r.first_name)",
  },
  patients: {
    fullName: "(r.last_name || ' ' || r.first_name)",
    age: "(CASE WHEN r.birth_date IS NULL THEN NULL ELSE CAST((julianday('now') - julianday(r.birth_date)) / 365.25 AS INTEGER) END)",
  },
  visits: { due: "(r.fee - r.paid)" },
  dental_treatments: { due: "(r.fee - r.paid)" },
  vet_visits: { due: "(r.fee - r.paid)" },
  medicine_lots: { daysLeft: "(CAST(julianday(r.expiry_date) - julianday(date('now')) AS INTEGER))" },
  animals: {
    age: "(CASE WHEN r.birth_date IS NULL THEN NULL ELSE CAST((julianday('now') - julianday(r.birth_date)) / 365.25 AS INTEGER) END)",
  },
  lab_requests: {
    testCount: "(SELECT count(*) FROM lab_results lr WHERE lr.request_id = r.id AND lr.deleted_at IS NULL)",
    due: "(r.total - r.paid)",
  },
  physio_plans: {
    sessionsDone: "(SELECT count(*) FROM physio_sessions ps WHERE ps.plan_id = r.id AND ps.deleted_at IS NULL)",
  },
  finance_accounts: {
    balance:
      "(r.opening_balance + coalesce((SELECT sum(CASE WHEN ft.kind = 'income' THEN ft.amount ELSE -ft.amount END) FROM finance_transactions ft WHERE ft.account_id = r.id AND ft.deleted_at IS NULL), 0))",
  },
};

/** Expression producing the label of a resource row (alias `x`). */
function labelExpr(resource: ResourceId, alias: string): string {
  const def = RESOURCES[resource];
  if (resource === "employees") return `(${alias}.last_name || ' ' || ${alias}.first_name)`;
  if (resource === "leave_requests") return `${alias}.start_date`;
  if (resource === "patients") return `(${alias}.last_name || ' ' || ${alias}.first_name)`;
  if (resource === "animals") return `(${alias}.name || ' — ' || ${alias}.owner_name)`;
  if (resource === "physio_plans")
    return `((SELECT p.last_name || ' ' || p.first_name FROM patients p WHERE p.id = ${alias}.patient_id) || ' — ' || ${alias}.diagnosis)`;
  if (resource === "lab_requests")
    return `(${alias}.reference || ' — ' || (SELECT p.last_name || ' ' || p.first_name FROM patients p WHERE p.id = ${alias}.patient_id))`;
  return `${alias}.${columnName(resource, def.label)}`;
}

export function columnName(resource: ResourceId, key: string): string {
  const columns = getTableColumns(RESOURCE_TABLES[resource]) as Record<string, { name: string }>;
  const col = columns[key];
  if (!col) throw new Error(`Unknown column ${resource}.${key}`);
  return col.name;
}

export interface ResourceHooks {
  /** Validate / complete values before insert or update. */
  beforeSave?: (ctx: Context, values: Record<string, unknown>, existing: Record<string, unknown> | null) => Promise<void>;
  afterSave?: (ctx: Context, id: string, values: Record<string, unknown>, existing: Record<string, unknown> | null) => Promise<void>;
  beforeDelete?: (ctx: Context, existing: Record<string, unknown>) => Promise<void>;
}

const hooks: Partial<Record<ResourceId, ResourceHooks>> = {};

export function registerResourceHooks(resource: ResourceId, h: ResourceHooks): void {
  hooks[resource] = { ...hooks[resource], ...h };
}

function assertResourceAccess(ctx: Context, def: ResourceDef, mode: "read" | "write"): void {
  if (def.id === "customers") {
    if (!CUSTOMER_MODULES.some((m) => ctx.isActive(m))) throw new AppError("MODULE_INACTIVE", "error.moduleInactive");
  } else {
    ctx.requireModule(def.module);
  }
  ctx.require(mode === "read" ? def.read : def.write);
}

function visibleFields(ctx: Context, def: ResourceDef): FieldDef[] {
  return def.fields.filter((f) => !f.sensitive || ctx.can(f.sensitive));
}

const listInput = z.object({
  resource: z.enum(RESOURCE_IDS),
  search: z.string().max(120).default(""),
  sort: z.string().max(40).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(10000).default(25),
  filters: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).default({}),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default(""),
});

export type ListInput = z.infer<typeof listInput>;

export function listResource(ctx: Context, input: ListInput) {
  const def = RESOURCES[input.resource];
  assertResourceAccess(ctx, def, "read");
  const table = getTableName(RESOURCE_TABLES[def.id]);
  const fields = visibleFields(ctx, def);
  const virtual = VIRTUAL_SQL[def.id] ?? {};

  const select: string[] = ["r.id AS id", "r.created_at AS createdAt", "r.updated_at AS updatedAt"];
  for (const f of fields) {
    select.push(`r.${columnName(def.id, f.key)} AS "${f.key}"`);
    if (f.type === "ref" && f.ref) {
      const refTable = getTableName(RESOURCE_TABLES[f.ref]);
      select.push(`(SELECT ${labelExpr(f.ref, "x")} FROM ${refTable} x WHERE x.id = r.${columnName(def.id, f.key)}) AS "${f.key}Label"`);
    }
  }
  for (const v of def.virtual ?? []) {
    if (virtual[v.key]) select.push(`${virtual[v.key]} AS "${v.key}"`);
  }

  const where: string[] = ["r.deleted_at IS NULL"];
  const params: unknown[] = [];

  const search = input.search.trim();
  if (search) {
    const cols = fields.filter((f) => f.search).map((f) => `r.${columnName(def.id, f.key)}`);
    if (cols.length) {
      const terms = search.split(/\s+/).slice(0, 5);
      for (const term of terms) {
        where.push(`(${cols.map((c) => `${c} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
        const escaped = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
        for (let i = 0; i < cols.length; i++) params.push(escaped);
      }
    }
  }

  for (const [key, value] of Object.entries(input.filters)) {
    const field = fields.find((f) => f.key === key && (f.filter || f.type === "ref"));
    if (!field || value === "" || value === null) continue;
    where.push(`r.${columnName(def.id, key)} = ?`);
    params.push(field.type === "boolean" ? (value === true || value === "true" ? 1 : 0) : value);
  }

  if (def.dateField) {
    const col = `r.${columnName(def.id, def.dateField)}`;
    if (input.from) {
      where.push(`${col} >= ?`);
      params.push(input.from);
    }
    if (input.to) {
      where.push(`${col} <= ?`);
      params.push(input.to);
    }
  }

  const sortKey = input.sort ?? def.defaultSort.key;
  const dir = (input.dir ?? def.defaultSort.dir) === "desc" ? "DESC" : "ASC";
  let orderBy: string;
  if (sortKey === "createdAt") orderBy = "r.created_at";
  else if (virtual[sortKey] && (def.virtual ?? []).some((v) => v.key === sortKey)) orderBy = `"${sortKey}"`;
  else if (fields.some((f) => f.key === sortKey)) {
    const field = fields.find((f) => f.key === sortKey)!;
    orderBy = field.type === "ref" ? `"${sortKey}Label"` : `r.${columnName(def.id, sortKey)}`;
  } else orderBy = `r.${columnName(def.id, def.defaultSort.key)}`;
  const textual = fields.find((f) => f.key === sortKey && ["text", "email", "textarea"].includes(f.type));

  const whereSql = where.join(" AND ");
  const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM ${table} r WHERE ${whereSql}`, params)?.n ?? 0;
  const rows = ctx.db.all(
    `SELECT ${select.join(", ")} FROM ${table} r WHERE ${whereSql} ORDER BY ${orderBy}${textual ? " COLLATE NOCASE" : ""} ${dir}, r.id ASC LIMIT ? OFFSET ?`,
    [...params, input.pageSize, (input.page - 1) * input.pageSize],
  );
  for (const row of rows) {
    for (const f of fields) {
      if (f.type === "boolean") row[f.key] = row[f.key] === 1 || row[f.key] === true;
    }
  }
  return { rows, total: Number(total) };
}

export async function getResource(ctx: Context, resource: ResourceId, id: string) {
  const def = RESOURCES[resource];
  assertResourceAccess(ctx, def, "read");
  const table = getTableName(RESOURCE_TABLES[resource]);
  const raw = ctx.db.get<Record<string, unknown>>(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [id]);
  if (!raw) throw new AppError("NOT_FOUND");
  const out: Record<string, unknown> = { id };
  for (const f of visibleFields(ctx, def)) {
    const v = raw[columnName(resource, f.key)];
    out[f.key] = f.type === "boolean" ? v === 1 : v;
  }
  return out;
}

async function loadExisting(ctx: Context, resource: ResourceId, id: string): Promise<Record<string, unknown>> {
  const table = RESOURCE_TABLES[resource] as SQLiteTable & { id: never; deletedAt: never };
  const columns = getTableColumns(table) as Record<string, never>;
  const row = await ctx.orm.select().from(table).where(eq(columns.id, id)).get();
  if (!row || (row as { deletedAt?: string | null }).deletedAt) throw new AppError("NOT_FOUND");
  return row as Record<string, unknown>;
}

async function assertRefsExist(ctx: Context, def: ResourceDef, values: Record<string, unknown>): Promise<void> {
  for (const f of def.fields) {
    if (f.type !== "ref" || !f.ref) continue;
    const v = values[f.key];
    if (v === undefined || v === null || v === "") continue;
    const refTable = getTableName(RESOURCE_TABLES[f.ref]);
    const exists = ctx.db.get(`SELECT 1 AS ok FROM ${refTable} WHERE id = ? AND deleted_at IS NULL`, [v]);
    if (!exists) throw new AppError("VALIDATION", "error.validation", { fields: { [f.key]: "error.refMissing" } });
  }
}

const AUTO_CODE_FIELD: Partial<Record<ResourceId, string>> = {
  products: "sku",
  warehouses: "code",
  suppliers: "code",
  customers: "code",
  employees: "matricule",
  patients: "fileNumber",
  animals: "code",
  lab_requests: "reference",
};

export async function saveResource(
  ctx: Context,
  resource: ResourceId,
  values: Record<string, unknown>,
  id?: string,
): Promise<{ id: string }> {
  const def = RESOURCES[resource];
  assertResourceAccess(ctx, def, "write");
  const allowed = new Set(def.fields.filter((f) => !f.readOnly && (!f.sensitive || ctx.can(f.sensitive))).map((f) => f.key));
  const parsed = resourceSchema(def, allowed).safeParse(values);
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[issue.path.join(".") || "_"] ??= issue.message;
    throw new AppError("VALIDATION", "error.validation", { fields });
  }
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed.data)) {
    const field = def.fields.find((f) => f.key === k)!;
    data[k] = v === "" && (field.type === "ref" || field.type === "date" || field.type === "select") ? null : v;
  }

  const existing = id ? await loadExisting(ctx, resource, id) : null;
  if (!existing) {
    for (const f of def.fields) {
      if (data[f.key] === undefined && f.default !== undefined) data[f.key] = f.default;
    }
    const codeField = AUTO_CODE_FIELD[resource];
    if (codeField && def.codePrefix && !data[codeField]) {
      data[codeField] = (await ctx.core.nextNumber(`code:${resource}`, def.codePrefix)).replace(/-\d{4}-/, "-");
    }
  }
  await assertRefsExist(ctx, def, data);
  await hooks[resource]?.beforeSave?.(ctx, data, existing);

  const table = RESOURCE_TABLES[resource];
  const columns = getTableColumns(table) as Record<string, never>;
  let recordId: string;
  if (existing) {
    recordId = existing.id as string;
    await ctx.orm
      .update(table)
      .set({ ...data, updatedAt: ctx.nowIso() } as never)
      .where(eq(columns.id, recordId));
    await ctx.audit(`${resource}.update`, resource, recordId, diff(existing, data));
    await ctx.core.recordChange(resource, recordId, "update", data);
  } else {
    recordId = newId();
    await ctx.orm.insert(table).values({ ...data, id: recordId, createdBy: ctx.userId } as never);
    await ctx.audit(`${resource}.create`, resource, recordId, redact(def, data));
    await ctx.core.recordChange(resource, recordId, "insert", data);
  }
  await hooks[resource]?.afterSave?.(ctx, recordId, data, existing);
  return { id: recordId };
}

export async function deleteResource(ctx: Context, resource: ResourceId, id: string): Promise<void> {
  const def = RESOURCES[resource];
  assertResourceAccess(ctx, def, "write");
  const existing = await loadExisting(ctx, resource, id);
  await hooks[resource]?.beforeDelete?.(ctx, existing);
  const table = RESOURCE_TABLES[resource];
  const columns = getTableColumns(table) as Record<string, never>;
  await ctx.orm
    .update(table)
    .set({ deletedAt: ctx.nowIso() } as never)
    .where(eq(columns.id, id));
  await ctx.audit(`${resource}.delete`, resource, id);
  await ctx.core.recordChange(resource, id, "delete");
}

function redact(def: ResourceDef, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    const f = def.fields.find((x) => x.key === k);
    out[k] = f?.sensitive ? "***" : v;
  }
  return out;
}

function diff(before: Record<string, unknown>, after: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after)) {
    const prev = before[k];
    const norm = typeof prev === "boolean" ? prev : prev ?? null;
    if (norm !== (v ?? null)) out[k] = { from: prev ?? null, to: v ?? null };
  }
  return out;
}

export function resourceMethods(): MethodMap {
  return {
    "resource.list": method({
      input: listInput,
      handler: async (ctx, input) => listResource(ctx, input),
    }),
    "resource.get": method({
      input: z.object({ resource: z.enum(RESOURCE_IDS), id: z.string().max(64) }),
      handler: async (ctx, input) => getResource(ctx, input.resource, input.id),
    }),
    "resource.save": method({
      mutates: true,
      input: z.object({
        resource: z.enum(RESOURCE_IDS),
        id: z.string().max(64).optional(),
        values: z.record(z.string(), z.unknown()),
      }),
      handler: async (ctx, input) => saveResource(ctx, input.resource, input.values, input.id),
    }),
    "resource.delete": method({
      mutates: true,
      input: z.object({ resource: z.enum(RESOURCE_IDS), id: z.string().max(64) }),
      handler: async (ctx, input) => {
        await deleteResource(ctx, input.resource, input.id);
        return true;
      },
    }),
    "resource.options": method({
      input: z.object({ resource: z.enum(RESOURCE_IDS), search: z.string().max(80).default(""), limit: z.number().int().min(1).max(500).default(200) }),
      handler: async (ctx, input) => {
        const def = RESOURCES[input.resource];
        assertResourceAccess(ctx, def, "read");
        const table = getTableName(RESOURCE_TABLES[def.id]);
        const label = labelExpr(def.id, "r");
        const params: unknown[] = [];
        let where = "r.deleted_at IS NULL";
        if (input.search) {
          where += ` AND ${label} LIKE ?`;
          params.push(`%${input.search}%`);
        }
        if (def.fields.some((f) => f.key === "active")) where += " AND r.active = 1";
        if (def.id === "employees") where += " AND r.status = 'active'";
        return ctx.db.all<{ id: string; label: string }>(
          `SELECT r.id AS id, ${label} AS label FROM ${table} r WHERE ${where} ORDER BY ${label} COLLATE NOCASE LIMIT ?`,
          [...params, input.limit],
        );
      },
    }),
  };
}
