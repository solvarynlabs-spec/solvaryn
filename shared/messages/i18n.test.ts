// @vitest-environment node
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_PERMISSIONS, MODULE_IDS } from "../modules";
import { BUILT_IN_ROLES } from "../roles";
import { RESOURCE_IDS, RESOURCES } from "../resources";
import { fr } from "./fr";
import { en } from "./en";
import { ar } from "./ar";

const ROOT = join(__dirname, "..", "..");
const NAMESPACES =
  "common|nav|field|opt|status|res|error|validation|login|setup|auth|lock|password|dashboard|pos|stock|invoice|crm|hr|payroll|finance|reports|users|roles|audit|backup|modules|module|license|settings|demo|sync|updates|about|notif|palette|shortcuts|theme|role|perm|table|export|form|calendar|customers|marketplace|app|window|guard|company|day|doc|product|catalog|printers|barcode|care|clinic|dental|pharmacy|vet|lab|physio";

function sourceFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) {
        if (f !== "messages" && f !== "node_modules") walk(p);
      } else if (/\.(ts|tsx)$/.test(f) && !/\.test\./.test(f)) out.push(p);
    }
  };
  ["src", "electron", "shared"].forEach((d) => walk(join(ROOT, d)));
  return out;
}

/** Every key the application can ask for: literals found in the code plus keys built from data. */
function requiredKeys(): Set<string> {
  const files = sourceFiles().map((f) => readFileSync(f, "utf8"));
  const all = files.join("\n");
  // Strings that look like keys but are RPC method names, audit actions or permissions.
  const ignored = new Set<string>(ALL_PERMISSIONS);
  for (const m of all.matchAll(/"([a-zA-Z.]+)":\s*method\(/g)) ignored.add(m[1]);
  for (const m of all.matchAll(/audit\(\s*"([a-zA-Z.]+)"/g)) ignored.add(m[1]);
  for (const m of all.matchAll(/(?:rpc|useRpc)(?:<[^>]*>)?\(\s*(?:[^"()]*\?\s*)?"([a-zA-Z.]+)"/g)) ignored.add(m[1]);
  ["dashboard.read", "settings.read", "settings.write", "users.manage", "audit.read", "backup.manage", "modules.manage", "license.manage", "customers.read", "customers.write"].forEach((p) => ignored.add(p));

  const keys = new Set<string>();
  const re = new RegExp(`["'\`]((?:${NAMESPACES})\\.[A-Za-z0-9_.]+)["'\`]`, "g");
  for (const m of all.matchAll(re)) if (!m[1].endsWith(".") && !ignored.has(m[1])) keys.add(m[1]);
  // A literal passed straight to t() is always a translation key, even if it looks like a permission.
  for (const m of all.matchAll(/\bt\(\s*"([a-zA-Z_.]+)"/g)) if (!m[1].endsWith(".")) keys.add(m[1]);

  const add = (prefix: string, values: readonly string[]) => values.forEach((v) => keys.add(`${prefix}.${v}`));
  for (const id of RESOURCE_IDS) {
    const r = RESOURCES[id];
    add(`res.${id}`, ["title", "description", "new", "edit", "emptyTitle", "emptyBody"]);
    for (const f of r.fields) {
      if (!keys.has(`field.${id}.${f.key}`)) keys.add(`field.${f.key}`);
      if (f.options) for (const o of f.options) if (!(`status.${o}` in fr)) keys.add(`opt.${f.key}.${o}`);
    }
    for (const v of r.virtual ?? []) keys.add(`field.${v.key}`);
  }
  for (const m of MODULE_IDS) add(`module.${m}`, ["name", "description"]);
  add("perm", ALL_PERMISSIONS);
  add("role", BUILT_IN_ROLES.map((r) => r.code));
  add("nav.group", ["overview", "care", "sales", "operations", "people", "finance", "admin"]);
  add("status", [
    "paid", "completed", "approved", "accepted", "active", "won", "validated", "issued", "open", "sent", "partial", "pending",
    "draft", "overdue", "cancelled", "rejected", "refunded", "lost", "expired", "closed", "inactive", "new", "qualified",
    "converted", "in_progress", "invoiced", "left", "contacted",
  ]);
  add("opt.paymentMethod", ["cash", "card", "cheque", "transfer", "ccp"]);
  add("opt.moveKind", ["in", "out", "transfer", "adjustment"]);
  add("opt.moveSource", ["manual", "pos", "invoice", "inventory", "transfer", "refund"]);
  add("opt.kind", ["cash", "bank", "ccp", "income", "expense"]);
  add("invoice.kind", ["invoice", "quote", "credit_note"]);
  for (const p of ["description", "edit", "issueAction", "issueTitle", "new", "saveIssue", "title"]) add(`invoice.${p}`, ["invoice", "quote", "credit_note"]);
  add("doc.kind", ["invoice", "quote", "credit_note"]);
  add("doc.amountInWords", ["invoice", "credit_note"]);
  add("crm.marked", ["won", "lost", "open"]);
  add("license.kind", ["trial", "subscription", "lifetime"]);
  add("license.status", ["active", "trial", "expired", "invalid", "missing"]);
  add("license.reason", ["expired", "clock", "signature", "product", "machine", "format", "missing", "maxUsers"]);
  add("updates.status", ["available", "none", "downloading", "downloaded", "error", "dev", "notConfigured"]);
  add("backup.kind", ["auto", "manual", "pre-restore"]);
  add("notif.levels", ["info", "warning", "danger"]);
  add("reports.origin", ["pos", "invoice"]);
  add("theme", ["light", "dark", "system"]);
  add("day", ["0", "1", "2", "3", "4", "5", "6"]);
  add("finance", ["fromAccountId", "toAccountId"]);
  add("settings", ["invoicePrefix", "quotePrefix", "creditNotePrefix", "posPrefix"]);
  add("validation", ["required", "email", "min", "max", "maxLength", "invalid", "number", "date", "password", "passwordMismatch", "phone", "unique", "duplicate"]);
  add("product", ["erp", "pos", "stock", "invoice", "crm", "hr", "finance", "payroll", "clinic", "dental", "pharmacy", "vet", "lab", "physio"].map((p) => `${p}.tagline`));
  add("care.statusSet", ["scheduled", "confirmed", "arrived", "done", "cancelled", "no_show"]);
  add("doc.health.cert", ["rest", "aptitude", "inaptitude", "school", "sport", "attendance", "other"]);
  add("opt.paymentMethod", ["chifa"]);
  add("error", ["NOT_FOUND", "CONFLICT", "INTERNAL", "inUse", "internal", "notFound", "network"]);
  return keys;
}

describe("translations", () => {
  const keys = requiredKeys();
  const dicts = { fr, en, ar };

  it("every locale defines every key used by the application", () => {
    const missing = Object.fromEntries(Object.entries(dicts).map(([l, d]) => [l, [...keys].filter((k) => !(k in d)).sort()]));
    if (process.env.I18N_DUMP) writeFileSync(process.env.I18N_DUMP, JSON.stringify(missing, null, 1));
    expect(missing.fr).toEqual([]);
    expect(missing.en).toEqual([]);
    expect(missing.ar).toEqual([]);
  });

  it("locales have the same keys and the same placeholders", () => {
    for (const [locale, dict] of Object.entries({ en, ar })) {
      expect(Object.keys(dict).filter((k) => !(k in fr)), `${locale} extra keys`).toEqual([]);
      for (const [k, v] of Object.entries(fr)) {
        const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
        if (k in dict) expect(params(dict[k]), `${locale}:${k}`).toBe(params(v));
      }
    }
  });
});
