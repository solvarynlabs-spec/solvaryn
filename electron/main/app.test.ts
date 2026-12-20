// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, type OutputPort, type SolvarynApp } from "./app";
import type { SessionUser } from "./core/core";
import { canonicalJson, encodeLicenseKey, type LicensePayload } from "../../shared/license";
import { MODULE_IDS, type ModuleId } from "../../shared/modules";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const online = generateKeyPairSync("ed25519");
// Like production: the offline vendor key followed by the online order-server key.
const PUBLIC_PEM = publicKey.export({ type: "spki", format: "pem" }).toString() + online.publicKey.export({ type: "spki", format: "pem" }).toString();

function signLicense(payload: LicensePayload) {
  return { payload, signature: sign(null, Buffer.from(canonicalJson(payload)), privateKey).toString("base64") };
}

const saved: { name: string; data: Buffer | string }[] = [];
const output: OutputPort = {
  savePdf: async (_html, name) => name,
  print: async () => true,
  listPrinters: async () => [{ name: "POS-80", displayName: "POS-80", isDefault: false }],
  saveFile: async (data, name) => {
    saved.push({ name, data });
    return name;
  },
  chooseFile: async () => null,
  chooseDirectory: async () => null,
  openPath: async () => undefined,
};

let dir: string;
let app: SolvarynApp;
let admin: SessionUser;

async function call<T = any>(name: string, payload?: unknown, user: SessionUser | null = admin): Promise<T> {
  return (await app.router.callAs(user, name, payload)) as T;
}

async function boot(modules: ModuleId[] = [...MODULE_IDS]) {
  dir = mkdtempSync(join(tmpdir(), "solvaryn-test-"));
  app = await createApp({
    dataFile: join(dir, "test.db"),
    backupDir: join(dir, "backups"),
    product: { productId: "erp", productName: "Solvaryn ERP", version: "1.0.0", shippedModules: modules },
    publicKeyPem: PUBLIC_PEM,
    output,
    platform: { appVersion: "1.0.0", dataDir: dir, isOnline: () => true, checkForUpdates: async () => ({ status: "disabled" }), installUpdate: async () => undefined },
  });
  const setup = (await app.router.callAs(null, "auth.setup", {
    companyName: "Test SARL",
    adminName: "Admin",
    email: "admin@test.dz",
    password: "Secret123",
  })) as { user: SessionUser };
  admin = setup.user;
}

beforeEach(async () => {
  saved.length = 0;
  await boot();
});

afterEach(() => {
  app.close();
  rmSync(dir, { recursive: true, force: true });
});

async function firstOption(resource: string) {
  const opts = await call<{ id: string; label: string }[]>("resource.options", { resource });
  return opts[0];
}

async function createProduct(name: string, price: number, extra: Record<string, unknown> = {}) {
  const tax = (await call<{ id: string; label: string }[]>("resource.options", { resource: "tax_rates" })).find((o) => o.label.includes("19"))!;
  return call<{ id: string }>("resource.save", {
    resource: "products",
    values: { name, price, taxRateId: tax.id, unit: "pcs", minStock: 2, trackStock: true, active: true, ...extra },
  });
}

describe("setup and authentication", () => {
  it("refuses a second setup", async () => {
    await expect(
      app.router.callAs(null, "auth.setup", { companyName: "XY", adminName: "YZ", email: "y@y.dz", password: "Secret123" }),
    ).rejects.toMatchObject({ code: "SETUP_DONE" });
  });

  it("rejects wrong passwords and locks the account after 5 failures", async () => {
    for (let i = 0; i < 5; i++) {
      await expect(app.router.callAs(null, "auth.login", { email: "admin@test.dz", password: "nope" })).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    }
    await expect(app.router.callAs(null, "auth.login", { email: "admin@test.dz", password: "Secret123" })).rejects.toMatchObject({ code: "ACCOUNT_LOCKED" });
  });

  it("logs in with the right password and records the audit trail", async () => {
    const r = (await app.router.callAs(null, "auth.login", { email: "ADMIN@test.dz", password: "Secret123" })) as { user: SessionUser };
    expect(r.user.permissions).toContain("users.manage");
    const audit = await call<{ rows: { action: string }[] }>("audit.list", {});
    expect(audit.rows.map((a) => a.action)).toContain("auth.login");
  });

  it("requires a session for protected methods", async () => {
    await expect(app.router.callAs(null, "resource.list", { resource: "products" })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("validates password strength", async () => {
    const roles = await call<{ id: string; code: string }[]>("roles.list");
    await expect(
      call("users.save", { email: "u@test.dz", displayName: "User", roleId: roles[0].id, password: "short" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("role-based access control", () => {
  it("prevents a cashier from editing products or managing users", async () => {
    const roles = await call<{ id: string; code: string }[]>("roles.list");
    const cashierRole = roles.find((r) => r.code === "cashier")!;
    await call("users.save", { email: "cashier@test.dz", displayName: "Caisse", roleId: cashierRole.id, password: "Cashier123" });
    const login = (await app.router.callAs(null, "auth.login", { email: "cashier@test.dz", password: "Cashier123" })) as { user: SessionUser };
    const cashier = login.user;
    await expect(call("resource.save", { resource: "products", values: { name: "X" } }, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(call("users.list", {}, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const list = await call<{ rows: unknown[] }>("resource.list", { resource: "products" }, cashier);
    expect(list.rows).toEqual([]);
  });

  it("hides sensitive employee fields without hr.sensitive", async () => {
    const dept = await call<{ id: string }>("resource.save", { resource: "departments", values: { name: "Ops" } });
    await call("resource.save", {
      resource: "employees",
      values: { lastName: "Doe", firstName: "Jane", hireDate: "2024-01-01", contractType: "cdi", status: "active", baseSalary: 5000000, nss: "123", departmentId: dept.id },
    });
    const restricted: SessionUser = { ...admin, permissions: ["hr.read"] };
    const list = await call<{ rows: Record<string, unknown>[] }>("resource.list", { resource: "employees" }, restricted);
    expect(list.rows[0].lastName).toBe("Doe");
    expect(list.rows[0]).not.toHaveProperty("baseSalary");
    expect(list.rows[0]).not.toHaveProperty("nss");
  });

  it("keeps at least one administrator", async () => {
    await expect(call("users.delete", { id: admin.id })).rejects.toMatchObject({ code: "BUSINESS_RULE" });
  });
});

describe("resources", () => {
  it("creates, searches, sorts, paginates and soft-deletes", async () => {
    for (let i = 1; i <= 30; i++) await createProduct(`Produit ${String(i).padStart(2, "0")}`, i * 1000);
    const page2 = await call<{ rows: { name: string; sku: string }[]; total: number }>("resource.list", { resource: "products", page: 2, pageSize: 10, sort: "price", dir: "desc" });
    expect(page2.total).toBe(30);
    expect(page2.rows[0].name).toBe("Produit 20");
    expect(page2.rows[0].sku).toMatch(/^ART-\d{5}$/);
    const found = await call<{ rows: { id: string }[]; total: number }>("resource.list", { resource: "products", search: "Produit 07" });
    expect(found.total).toBe(1);
    await call("resource.delete", { resource: "products", id: found.rows[0].id });
    const after = await call<{ total: number }>("resource.list", { resource: "products" });
    expect(after.total).toBe(29);
  });

  it("rejects invalid input with field errors", async () => {
    await expect(call("resource.save", { resource: "customers", values: { name: "", kind: "company", email: "bad" } })).rejects.toMatchObject({
      code: "VALIDATION",
      details: { fields: expect.objectContaining({ name: expect.any(String), email: "email" }) },
    });
  });

  it("rejects unknown fields (mass assignment)", async () => {
    await expect(call("resource.save", { resource: "customers", values: { name: "A", kind: "company", deletedAt: "x" } })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("stock", () => {
  it("tracks entries, weighted average cost and refuses negative exits", async () => {
    const p = await createProduct("Clé USB", 150000);
    const wh = await firstOption("warehouses");
    await call("stock.moves.create", { kind: "in", date: "2026-01-05", productId: p.id, warehouseId: wh.id, quantity: 10, unitCost: 100000 });
    await call("stock.moves.create", { kind: "in", date: "2026-01-06", productId: p.id, warehouseId: wh.id, quantity: 10, unitCost: 120000 });
    const product = await call<{ cost: number }>("resource.get", { resource: "products", id: p.id });
    expect(product.cost).toBe(110000);
    await expect(call("stock.moves.create", { kind: "out", date: "2026-01-07", productId: p.id, warehouseId: wh.id, quantity: 25 })).rejects.toMatchObject({
      code: "BUSINESS_RULE",
      message: "stock.err.insufficient",
    });
    const levels = await call<{ rows: { quantity: number; value: number }[] }>("stock.levels", {});
    expect(levels.rows[0].quantity).toBe(20);
    expect(levels.rows[0].value).toBe(2200000);
  });

  it("validates an inventory count into adjustments", async () => {
    const p = await createProduct("Rame A4", 75000);
    const wh = await firstOption("warehouses");
    await call("stock.moves.create", { kind: "in", date: "2026-01-05", productId: p.id, warehouseId: wh.id, quantity: 12 });
    const inv = await call<{ id: string }>("stock.inventories.create", { warehouseId: wh.id, date: "2026-01-10" });
    const detail = await call<{ lines: { id: string; expected: number }[] }>("stock.inventories.get", { id: inv.id });
    expect(detail.lines[0].expected).toBe(12);
    await call("stock.inventories.count", { inventoryId: inv.id, counts: [{ lineId: detail.lines[0].id, counted: 9 }] });
    const res = await call<{ adjustments: number }>("stock.inventories.validate", { id: inv.id });
    expect(res.adjustments).toBe(1);
    const levels = await call<{ rows: { quantity: number }[] }>("stock.levels", {});
    expect(levels.rows[0].quantity).toBe(9);
  });
});

describe("POS → stock → finance integration", () => {
  it("sells, decrements stock, refunds and posts the session to finance", async () => {
    const p = await createProduct("Café", 39000);
    const wh = await firstOption("warehouses");
    await call("stock.moves.create", { kind: "in", date: "2026-01-05", productId: p.id, warehouseId: wh.id, quantity: 10 });
    await expect(call("pos.sale.create", { lines: [{ productId: p.id, quantity: 1 }], paymentMethod: "cash", amountPaid: 100000 })).rejects.toMatchObject({
      message: "pos.err.noSession",
    });
    await call("pos.session.open", { openingFloat: 500000 });
    // 2 × 390.00 HT + 19 % = 928.20 TTC
    await expect(call("pos.sale.create", { lines: [{ productId: p.id, quantity: 2 }], paymentMethod: "cash", amountPaid: 50000 })).rejects.toMatchObject({
      message: "pos.err.insufficientPayment",
    });
    const sale = await call<{ id: string; total: number; change: number }>("pos.sale.create", {
      lines: [{ productId: p.id, quantity: 2 }],
      paymentMethod: "cash",
      amountPaid: 100000,
    });
    expect(sale.total).toBe(92820);
    expect(sale.change).toBe(7180);
    let levels = await call<{ rows: { quantity: number }[] }>("stock.levels", {});
    expect(levels.rows[0].quantity).toBe(8);

    await call("pos.sale.refund", { id: sale.id, reason: "Erreur client" });
    levels = await call<{ rows: { quantity: number }[] }>("stock.levels", {});
    expect(levels.rows[0].quantity).toBe(10);

    await call("pos.sale.create", { lines: [{ productId: p.id, quantity: 1 }], paymentMethod: "cash", amountPaid: 46410 });
    const closed = await call<{ expected: number; difference: number }>("pos.session.close", { countedCash: 500000 + 46410 });
    expect(closed.expected).toBe(546410);
    expect(closed.difference).toBe(0);
    const tx = await call<{ rows: { amount: number; source: string }[] }>("resource.list", { resource: "finance_transactions" });
    expect(tx.rows.filter((r) => r.source === "pos").reduce((s, r) => s + r.amount, 0)).toBe(46410);
  });
});

describe("invoicing", () => {
  it("issues an invoice with legal numbering, stamp duty and payments", async () => {
    const p = await createProduct("Service", 1000000, { trackStock: false });
    const customer = await call<{ id: string }>("resource.save", { resource: "customers", values: { name: "Client SARL", kind: "company" } });
    const draft = await call<{ id: string; totals: { total: number; stampDuty: number } }>("invoice.save", {
      kind: "invoice",
      customerId: customer.id,
      date: "2026-03-10",
      dueDate: "2026-04-09",
      paymentMethod: "cash",
      lines: [{ productId: p.id, description: "Service", quantity: 2, unitPrice: 1000000, discountBp: 1000, taxRate: 1900 }],
    });
    // 2 × 10 000 − 10 % = 18 000 HT; TVA 3 420; TTC 21 420; timbre 1 % = 214.20
    expect(draft.totals.total).toBe(2142000 + 21420);
    expect(draft.totals.stampDuty).toBe(21420);
    const issued = await call<{ number: string }>("invoice.issue", { id: draft.id });
    expect(issued.number).toBe("FAC-2026-00001");
    await expect(call("invoice.save", { id: draft.id, kind: "invoice", customerId: customer.id, date: "2026-03-10", paymentMethod: "cash", lines: [{ description: "x", quantity: 1, unitPrice: 1, taxRate: 0 }] })).rejects.toMatchObject({
      message: "invoice.err.notDraft",
    });
    await expect(call("invoice.payment.add", { invoiceId: draft.id, date: "2026-03-12", amount: 99999999, method: "cash" })).rejects.toMatchObject({
      message: "invoice.err.overpayment",
    });
    const part = await call<{ status: string }>("invoice.payment.add", { invoiceId: draft.id, date: "2026-03-12", amount: 1000000, method: "cash" });
    expect(part.status).toBe("partial");
    const full = await call<{ status: string }>("invoice.payment.add", { invoiceId: draft.id, date: "2026-03-15", amount: 2163420 - 1000000, method: "transfer" });
    expect(full.status).toBe("paid");
    const tx = await call<{ rows: { amount: number; source: string }[] }>("resource.list", { resource: "finance_transactions" });
    expect(tx.rows.filter((r) => r.source === "invoice").reduce((s, r) => s + r.amount, 0)).toBe(2163420);
    const second = await call<{ id: string }>("invoice.save", {
      kind: "invoice",
      customerId: customer.id,
      date: "2026-03-11",
      paymentMethod: "transfer",
      lines: [{ description: "Autre", quantity: 1, unitPrice: 5000, taxRate: 900 }],
    });
    expect((await call<{ number: string }>("invoice.issue", { id: second.id })).number).toBe("FAC-2026-00002");
  });

  it("converts an accepted quote into a draft invoice", async () => {
    const customer = await call<{ id: string }>("resource.save", { resource: "customers", values: { name: "Prospect", kind: "individual" } });
    const quote = await call<{ id: string }>("invoice.save", {
      kind: "quote",
      customerId: customer.id,
      date: "2026-02-01",
      paymentMethod: "transfer",
      lines: [{ description: "Audit", quantity: 1, unitPrice: 5000000, taxRate: 1900 }],
    });
    await call("invoice.issue", { id: quote.id });
    await call("invoice.setQuoteStatus", { id: quote.id, status: "accepted" });
    const inv = await call<{ id: string }>("invoice.convertQuote", { id: quote.id });
    const detail = await call<{ invoice: { kind: string; status: string; total: number; sourceId: string } }>("invoice.get", { id: inv.id });
    expect(detail.invoice).toMatchObject({ kind: "invoice", status: "draft", total: 5950000, sourceId: quote.id });
  });

  it("exports CSV with formula-injection protection", async () => {
    await call("export.table", {
      title: "Test",
      columns: [{ key: "a", label: "A" }, { key: "m", label: "M", type: "money" }],
      rows: [{ a: "=HYPERLINK()", m: 12345 }],
      format: "csv",
    });
    const csv = String(saved[0].data);
    expect(csv).toContain("'=HYPERLINK()");
    expect(csv).toContain("123,45");
  });
});

describe("HR and payroll", () => {
  it("computes working days for leave and runs payroll", async () => {
    const emp = await call<{ id: string }>("resource.save", {
      resource: "employees",
      values: { lastName: "Saidi", firstName: "Imane", hireDate: "2024-01-01", contractType: "cdi", status: "active", baseSalary: 6000000, nonCotisableAllowance: 0, cotisableBonus: 0 },
    });
    const leaveType = (await call<{ id: string; label: string }[]>("resource.options", { resource: "leave_types" })).find((l) => l.label === "Congé annuel")!;
    // Sunday 2026-03-01 → Thursday 2026-03-05: 5 working days (Fri/Sat weekend).
    const leave = await call<{ id: string }>("resource.save", {
      resource: "leave_requests",
      values: { employeeId: emp.id, leaveTypeId: leaveType.id, startDate: "2026-03-01", endDate: "2026-03-07" },
    });
    const saved = await call<{ days: number; status: string }>("resource.get", { resource: "leave_requests", id: leave.id });
    expect(saved).toMatchObject({ days: 5, status: "pending" });
    await expect(
      call("resource.save", { resource: "leave_requests", values: { employeeId: emp.id, leaveTypeId: leaveType.id, startDate: "2026-03-03", endDate: "2026-03-04" } }),
    ).rejects.toMatchObject({ message: "hr.err.leaveOverlap" });
    await call("hr.leave.decide", { id: leave.id, decision: "approved" });

    const run = await call<{ id: string }>("payroll.run.create", { period: "2026-03" });
    const detail = await call<{ payslips: { net: number; employeeSocial: number; incomeTax: number; gross: number }[] }>("payroll.run.get", { id: run.id });
    const slip = detail.payslips[0];
    expect(slip.gross).toBe(6000000);
    expect(slip.employeeSocial).toBe(540000);
    expect(slip.net).toBe(slip.gross - slip.employeeSocial - slip.incomeTax);
    await expect(call("payroll.run.create", { period: "2026-03" })).rejects.toMatchObject({ message: "payroll.err.exists" });
    await call("payroll.run.validate", { id: run.id });
    const account = await firstOption("finance_accounts");
    await call("payroll.run.pay", { id: run.id, accountId: account.id });
    const tx = await call<{ rows: { source: string }[] }>("resource.list", { resource: "finance_transactions" });
    expect(tx.rows.filter((r) => r.source === "payroll")).toHaveLength(2);
  });
});

describe("licensing and modules", () => {
  it("starts a 30-day trial and accepts a valid signed license", async () => {
    const state = await call<{ status: string; daysLeft: number }>("license.state");
    expect(state.status).toBe("trial");
    expect(state.daysLeft).toBe(30);
    const lic = signLicense({
      v: 1,
      licenseId: "LIC-1",
      customer: "Test SARL",
      productId: "erp",
      modules: ["core", "catalog", "stock", "reports"],
      kind: "subscription",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 365 * 86400000).toISOString(),
      updatesUntil: null,
      maxUsers: 3,
      machineId: null,
    });
    const activated = await call<{ status: string }>("license.activate", { license: JSON.stringify(lic) });
    expect(activated.status).toBe("active");
    const boot = await call<{ activeModules: string[] }>("app.bootstrap");
    expect(boot.activeModules).toEqual(["core", "catalog", "stock", "reports"]);
    await expect(call("pos.session.current")).rejects.toMatchObject({ code: "MODULE_INACTIVE" });
  });

  it("activates a compact SLV1 key as issued by the Solvaryn Licences admin app", async () => {
    const lic = signLicense({
      v: 1,
      licenseId: "LIC-KEY",
      customer: "Clé SARL",
      productId: "erp",
      modules: ["core", "catalog", "stock", "pos", "reports"],
      kind: "subscription",
      issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      updatesUntil: null,
      maxUsers: 2,
      machineId: app.core.machine,
    });
    // Pasted with line breaks and spaces, as from an e-mail.
    const key = encodeLicenseKey(lic).replace(/(.{60})/g, "$1\n  ");
    const state = await call<{ status: string; licenseId: string }>("license.activate", { license: key });
    expect(state.status).toBe("active");
    expect(state.licenseId).toBe("LIC-KEY");
    // Bound to another PC: refused.
    const other = signLicense({ ...lic.payload, licenseId: "LIC-OTHER", machineId: "00000000-00000000-00000000-00000000" });
    await expect(call("license.activate", { license: encodeLicenseKey(other) })).rejects.toMatchObject({ message: "license.err.machine" });
  });

  it("accepts licenses signed by the online order server key, not by others", async () => {
    await boot();
    const payload: LicensePayload = {
      v: 1, licenseId: "LIC-ONLINE", customer: "Cabinet en ligne", productId: "erp", modules: ["core", "catalog"], kind: "subscription",
      issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 365 * 86400000).toISOString(), updatesUntil: null, maxUsers: 3, machineId: null,
    };
    const byServer = { payload, signature: sign(null, Buffer.from(canonicalJson(payload)), online.privateKey).toString("base64") };
    const state = await call<{ status: string; licenseId: string }>("license.activate", { license: encodeLicenseKey(byServer) });
    expect(state.status).toBe("active");
    expect(state.licenseId).toBe("LIC-ONLINE");
    const stranger = generateKeyPairSync("ed25519");
    const forged = { payload: { ...payload, licenseId: "LIC-FORGED" }, signature: sign(null, Buffer.from(canonicalJson({ ...payload, licenseId: "LIC-FORGED" })), stranger.privateKey).toString("base64") };
    await expect(call("license.activate", { license: encodeLicenseKey(forged) })).rejects.toMatchObject({ message: "license.err.signature" });
  });

  it("rejects tampered licenses", async () => {
    const lic = signLicense({
      v: 1,
      licenseId: "LIC-2",
      customer: "Test",
      productId: "erp",
      modules: ["core"],
      kind: "lifetime",
      issuedAt: new Date().toISOString(),
      expiresAt: null,
      updatesUntil: null,
      maxUsers: 1,
      machineId: null,
    });
    lic.payload.modules = [...MODULE_IDS];
    await expect(call("license.activate", { license: JSON.stringify(lic) })).rejects.toMatchObject({ code: "LICENSE_INVALID", message: "license.err.signature" });
  });

  it("switches to read-only when the license is expired", async () => {
    app.core.invalidate();
    await app.core.setInternal("trialStartedAt", new Date(Date.now() - 40 * 86400000).toISOString());
    app.core.invalidate();
    await expect(call("resource.save", { resource: "categories", values: { name: "X" } })).rejects.toMatchObject({ code: "LICENSE_READ_ONLY" });
    const list = await call<{ total: number }>("resource.list", { resource: "categories" });
    expect(list.total).toBe(0);
  });

  it("deactivates a module and blocks its dependents", async () => {
    await expect(call("modules.setEnabled", { moduleId: "catalog", enabled: false })).rejects.toMatchObject({ message: "modules.err.dependents" });
    await call("modules.setEnabled", { moduleId: "crm", enabled: false });
    await expect(call("crm.pipeline")).rejects.toMatchObject({ code: "MODULE_INACTIVE" });
    await call("modules.setEnabled", { moduleId: "crm", enabled: true });
    await expect(call("crm.pipeline")).resolves.toBeTruthy();
  });
});

describe("backups and no demo data", () => {
  it("backs up and restores the database", async () => {
    await call("resource.save", { resource: "categories", values: { name: "Avant" } });
    const b = await call<{ id: string; path: string }>("backup.create");
    expect(existsSync(b.path)).toBe(true);
    await call("resource.save", { resource: "categories", values: { name: "Après" } });
    expect((await call<{ total: number }>("resource.list", { resource: "categories" })).total).toBe(2);
    await call("backup.restore", { id: b.id });
    expect(app.router.session).toBeNull();
    const list = await call<{ rows: { name: string }[] }>("resource.list", { resource: "categories" });
    expect(list.rows.map((r) => r.name)).toEqual(["Avant"]);
    const backups = await call<{ items: { kind: string }[] }>("backup.list");
    expect(backups.items.some((i) => i.kind === "pre-restore")).toBe(true);
  });

  it("ships no demonstration data and cannot create any", async () => {
    expect((await call<{ present: boolean }>("demo.status")).present).toBe(false);
    await expect(call("demo.seed")).rejects.toBeTruthy();
  });
});

describe("health editions", () => {
  async function save(resource: string, values: Record<string, unknown>, id?: string) {
    return call<{ id: string }>("resource.save", { resource, values, ...(id ? { id } : {}) });
  }

  it("validates FDI teeth and lab flags", async () => {
    const { isValidTooth, labFlag } = await import("./modules/health");
    expect([11, 18, 48, 55, 85].every(isValidTooth)).toBe(true);
    expect([0, 10, 19, 49, 86, 90].some(isValidTooth)).toBe(false);
    expect(labFlag("0,7", 0.7, 1.1)).toBe("normal");
    expect(labFlag("1.4", 0.7, 1.1)).toBe("high");
    expect(labFlag("0.5", 0.7, null)).toBe("low");
    expect(labFlag("négatif", 0.7, 1.1)).toBeNull();
  });

  it("books appointments without overlap and hides medical data from reception", async () => {
    const doc = await save("practitioners", { name: "Dr Benali", specialty: "Généraliste", active: true });
    const patient = await save("patients", { lastName: "Haddad", firstName: "Amina", gender: "f", birthDate: "1990-04-12", allergies: "Pénicilline", insurer: "cnas" });
    await save("appointments", { date: "2026-12-20", time: "09:00", duration: 30, patientId: patient.id, practitionerId: doc.id, status: "scheduled" });
    await expect(save("appointments", { date: "2026-12-20", time: "09:15", duration: 20, patientId: patient.id, practitionerId: doc.id, status: "scheduled" })).rejects.toMatchObject({
      message: "care.err.slotTaken",
    });
    await save("appointments", { date: "2026-12-20", time: "09:30", duration: 20, patientId: patient.id, practitionerId: doc.id, status: "scheduled" });
    await expect(save("appointments", { date: "2026-12-20", time: "9h", patientId: patient.id, status: "scheduled" })).rejects.toBeTruthy();

    const visit = await save("visits", { date: "2026-12-20", patientId: patient.id, practitionerId: doc.id, fee: 200000, paid: 150000, paymentMethod: "cash" });
    await expect(save("visits", { date: "2026-12-20", patientId: patient.id, practitionerId: doc.id, fee: 200000, paid: 300000, paymentMethod: "cash" }, visit.id)).rejects.toMatchObject({
      details: { fields: { paid: "care.err.paidAboveFee" } },
    });
    const file = await call<{ patient: Record<string, unknown>; balance: number }>("care.patient.file", { id: patient.id });
    expect(file.patient.allergies).toBe("Pénicilline");
    expect(file.balance).toBe(50000);
    await expect(call("resource.delete", { resource: "patients", id: patient.id })).rejects.toMatchObject({ message: "care.err.patientInUse" });

    const roles = await call<{ id: string; code: string }[]>("roles.list");
    const reception = roles.find((r) => r.code === "reception")!;
    await call("users.save", { email: "accueil@test.dz", displayName: "Accueil", roleId: reception.id, password: "Secret123" });
    const session = (await app.router.callAs(null, "auth.login", { email: "accueil@test.dz", password: "Secret123" })) as { user: SessionUser };
    const seen = await call<{ patient: Record<string, unknown> }>("care.patient.file", { id: patient.id }, session.user);
    expect(seen.patient.allergies).toBeUndefined();
  });

  it("runs a lab request from tests to validated report", async () => {
    const patient = await save("patients", { lastName: "Saidi", firstName: "Karim", gender: "m" });
    const glu = await save("lab_tests", { code: "GLY", name: "Glycémie", section: "biochemistry", sampleType: "blood", unit: "g/L", refLow: 0.7, refHigh: 1.1, price: 30000, active: true });
    const crp = await save("lab_tests", { code: "CRP", name: "CRP", section: "immunology", sampleType: "blood", refText: "< 6 mg/L", price: 50000, active: true });
    const req = await save("lab_requests", { date: "2026-12-18", patientId: patient.id, urgent: false, paid: 0 });
    await expect(call("lab.request.validate", { id: req.id })).rejects.toMatchObject({ message: "lab.err.noTests" });
    await call("lab.request.addTests", { id: req.id, testIds: [glu.id, crp.id] });
    let detail = await call<{ request: { total: number; status: string }; results: { id: string; testId: string; flag: string | null }[] }>("lab.request.detail", { id: req.id });
    expect(detail.request.total).toBe(80000);
    await expect(call("lab.request.validate", { id: req.id })).rejects.toMatchObject({ message: "lab.err.missingValues" });
    await call("lab.results.save", { id: req.id, results: detail.results.map((r) => ({ id: r.id, value: r.testId === glu.id ? "1,32" : "3", comment: "" })) });
    detail = await call("lab.request.detail", { id: req.id });
    expect(detail.results.find((r) => r.testId === glu.id)!.flag).toBe("high");
    await call("lab.request.validate", { id: req.id });
    await expect(call("lab.results.save", { id: req.id, results: [] })).rejects.toMatchObject({ message: "lab.err.locked" });
    await call("lab.request.deliver", { id: req.id });
    detail = await call("lab.request.detail", { id: req.id });
    expect(detail.request.status).toBe("delivered");
    await call("doc.labReport", { id: req.id, action: "pdf" });
  });

  it("checks dental teeth, closes physio plans and flags expiring batches", async () => {
    const patient = await save("patients", { lastName: "Meziane", firstName: "Lina", gender: "f" });
    const act = await save("dental_acts", { code: "D01", name: "Composite", price: 400000, active: true });
    await expect(save("dental_treatments", { date: "2026-12-18", patientId: patient.id, tooth: 19, actId: act.id, status: "planned" })).rejects.toMatchObject({ details: { fields: { tooth: "dental.err.tooth" } } });
    const tr = await save("dental_treatments", { date: "2026-12-18", patientId: patient.id, tooth: 36, actId: act.id, status: "planned" });
    expect((await call<{ fee: number }>("resource.get", { resource: "dental_treatments", id: tr.id })).fee).toBe(400000);

    const plan = await save("physio_plans", { patientId: patient.id, diagnosis: "Entorse cheville", startDate: "2026-12-01", sessionsPrescribed: 2, sessionFee: 150000, status: "active" });
    await save("physio_sessions", { planId: plan.id, date: "2026-12-02" });
    await save("physio_sessions", { planId: plan.id, date: "2026-12-04" });
    expect((await call<{ status: string }>("resource.get", { resource: "physio_plans", id: plan.id })).status).toBe("completed");
    await expect(save("physio_sessions", { planId: plan.id, date: "2026-12-06" })).rejects.toMatchObject({ message: "physio.err.planClosed" });

    const product = await createProduct("Paracétamol 500", 15000);
    await save("medicine_lots", { productId: product.id, lotNumber: "L1", expiryDate: "2026-12-01", quantity: 10, receivedDate: "2026-01-10" });
    await expect(save("medicine_lots", { productId: product.id, lotNumber: "L2", expiryDate: "2026-01-01", quantity: 5, receivedDate: "2026-02-01" })).rejects.toMatchObject({
      details: { fields: { expiryDate: "pharmacy.err.expiryBeforeReceipt" } },
    });
    const expiry = await call<{ lotNumber: string; daysLeft: number }[]>("pharmacy.expiry", { days: 90 });
    expect(expiry.map((l) => l.lotNumber)).toContain("L1");
    const summary = await call<{ care: { patients: number }; pharmacy: { expired: number } }>("health.summary");
    expect(summary.care.patients).toBe(1);
  });
});
