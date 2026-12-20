/**
 * Application assembly: builds the Core, registers every module's IPC
 * methods and integrations, and exposes background jobs. Free of Electron
 * imports so it can be exercised by integration tests.
 */
import { z } from "zod";
import { eq } from "drizzle-orm";
import ExcelJS from "exceljs";
import { Database } from "./db/client";
import * as t from "./db/schema";
import { Core, type ProductInfo } from "./core/core";
import { Router, method, noInput } from "./core/router";
import { resourceMethods } from "./core/resources";
import { BackupService } from "./core/backup";
import { hasDemoData, removeDemo } from "./core/demo";
import { AppError } from "./core/errors";
import { invoiceHtml, payslipHtml, receiptHtml, tableHtml, testPageHtml, toCsv, type DocContext, type TableColumn } from "./core/documents";
import { coreMethods } from "./modules/core";
import { checkLowStock, registerCatalogHooks, registerStockSubscriptions, stockMethods } from "./modules/stock";
import { posMethods } from "./modules/pos";
import { checkOverdueInvoices, invoiceMethods } from "./modules/invoice";
import { checkDueActivities, crmMethods, registerCrmHooks } from "./modules/crm";
import { checkPendingLeaves, hrMethods, registerHrHooks } from "./modules/hr";
import { financeMethods, registerFinanceHooks, registerFinanceSubscriptions } from "./modules/finance";
import { payrollMethods } from "./modules/payroll";
import { reportMethods } from "./modules/reports";
import { checkDueVaccines, checkExpiringLots, checkTodayAppointments, healthMethods, labRequestDetail, registerHealthHooks } from "./modules/health";
import { careReceiptHtml, certificateHtml, labReportHtml, prescriptionHtml } from "./core/health-docs";
import type { ModuleId } from "../../shared/modules";
import { PRODUCT_ACCENTS } from "./product-accents";
import { computeDocument } from "../../shared/calc";

export interface OutputPort {
  /** Renders HTML to PDF and asks where to save it. Returns the saved path or null if cancelled. */
  savePdf(html: string, defaultName: string, options?: { landscape?: boolean; receipt?: boolean }): Promise<string | null>;
  /** Prints. With `deviceName` it prints silently on that printer; otherwise it shows the dialog. */
  print(html: string, options?: { receipt?: boolean; receiptWidthMm?: number; deviceName?: string }): Promise<boolean>;
  listPrinters(): Promise<{ name: string; displayName: string; isDefault: boolean }[]>;
  saveFile(data: Buffer | string, defaultName: string, filter: { name: string; extensions: string[] }): Promise<string | null>;
  chooseFile(filter: { name: string; extensions: string[] }): Promise<string | null>;
  chooseDirectory(): Promise<string | null>;
  openPath(path: string): Promise<void>;
}

export interface PlatformPort {
  appVersion: string;
  dataDir: string;
  isOnline(): boolean;
  checkForUpdates(): Promise<{ status: string; version?: string; message?: string }>;
  installUpdate(): Promise<void>;
}

export interface AppOptions {
  dataFile: string;
  backupDir: string;
  product: ProductInfo;
  publicKeyPem: string;
  output: OutputPort;
  platform: PlatformPort;
  onNotification?: (n: { title: string; body: string; level: string }) => void;
  onSessionChanged?: () => void;
  logger?: (msg: string, err?: unknown) => void;
  now?: () => Date;
}

let hooksRegistered = false;

export async function createApp(options: AppOptions) {
  const db = new Database(options.dataFile);
  db.migrate();
  const core = new Core(db, options.product, { publicKeyPem: options.publicKeyPem, now: options.now, onNotification: options.onNotification });
  const router = new Router(core, options.logger);
  const backups = new BackupService(core, { dataFile: options.dataFile, defaultDir: options.backupDir });

  if (!hooksRegistered) {
    registerCatalogHooks();
    registerCrmHooks();
    registerHrHooks();
    registerFinanceHooks();
    registerHealthHooks();
    hooksRegistered = true;
  }
  registerStockSubscriptions(core);
  registerFinanceSubscriptions(core);

  if (await core.isSetUp()) {
    await core.syncModuleVersions();
  }
  await core.refreshModules();

  async function docContext(): Promise<DocContext> {
    const settings = await core.getSettings();
    const company = (await core.orm.select().from(t.company).get()) ?? null;
    return {
      locale: settings.locale,
      currency: settings.currency,
      dateFormat: settings.dateFormat,
      accent: PRODUCT_ACCENTS[options.product.productId] ?? "#1f6f8b",
      company: company as Record<string, unknown> | null,
      footer: settings.documentFooter,
      legalMentions: settings.legalMentions,
      receiptWidthMm: settings.receiptWidthMm,
    };
  }

  function patientDoc(ctx: { db: Database }, id: string | null | undefined) {
    if (!id) return null;
    return (
      ctx.db.get<Record<string, any>>(
        "SELECT file_number AS fileNumber, last_name AS lastName, first_name AS firstName, gender, birth_date AS birthDate FROM patients WHERE id = ?",
        [id],
      ) ?? null
    );
  }

  function practitionerDoc(ctx: { db: Database }, id: string | null | undefined) {
    if (!id) return null;
    return ctx.db.get<Record<string, any>>("SELECT name, specialty, order_number AS orderNumber FROM practitioners WHERE id = ?", [id]) ?? null;
  }

  type CareCtx = { db: Database; isActive: (m: ModuleId) => boolean; can: (p: string) => boolean };
  type ReceiptResource = "visits" | "dental_treatments" | "physio_sessions" | "vet_visits" | "lab_requests";
  function careReceiptData(ctx: CareCtx, resource: ReceiptResource, id: string) {
    const need = (m: ModuleId, p: string) => {
      if (!ctx.isActive(m) || !ctx.can(p)) throw new AppError("FORBIDDEN", "error.forbidden");
    };
    const pname = "(p.last_name || ' ' || p.first_name)";
    let row: Record<string, any> | undefined;
    if (resource === "visits") {
      need("care", "care.read");
      row = ctx.db.get(`SELECT v.id, v.date, v.fee AS total, v.paid, v.payment_method AS method, ${pname} AS patientName, coalesce(v.reason, '') AS label FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.id = ? AND v.deleted_at IS NULL`, [id]);
    } else if (resource === "dental_treatments") {
      need("dental", "dental.read");
      row = ctx.db.get(`SELECT d.id, d.date, d.fee AS total, d.paid, NULL AS method, ${pname} AS patientName, a.name || CASE WHEN d.tooth IS NULL THEN '' ELSE ' — ' || d.tooth END AS label FROM dental_treatments d JOIN patients p ON p.id = d.patient_id JOIN dental_acts a ON a.id = d.act_id WHERE d.id = ? AND d.deleted_at IS NULL`, [id]);
    } else if (resource === "physio_sessions") {
      need("physio", "physio.read");
      row = ctx.db.get(`SELECT s.id, s.date, s.fee AS total, s.paid, NULL AS method, ${pname} AS patientName, pl.diagnosis AS label FROM physio_sessions s JOIN physio_plans pl ON pl.id = s.plan_id JOIN patients p ON p.id = pl.patient_id WHERE s.id = ? AND s.deleted_at IS NULL`, [id]);
    } else if (resource === "vet_visits") {
      need("vet", "vet.read");
      row = ctx.db.get(`SELECT v.id, v.date, v.fee AS total, v.paid, v.payment_method AS method, a.owner_name || ' (' || a.name || ')' AS patientName, coalesce(v.reason, '') AS label FROM vet_visits v JOIN animals a ON a.id = v.animal_id WHERE v.id = ? AND v.deleted_at IS NULL`, [id]);
    } else {
      need("lab", "lab.read");
      row = ctx.db.get(`SELECT r.id, r.date, r.total, r.paid, NULL AS method, ${pname} AS patientName, r.reference AS label FROM lab_requests r JOIN patients p ON p.id = r.patient_id WHERE r.id = ? AND r.deleted_at IS NULL`, [id]);
    }
    if (!row) throw new AppError("NOT_FOUND");
    const lines =
      resource === "lab_requests"
        ? ctx.db.all<{ label: string; amount: number }>("SELECT t.name AS label, t.price AS amount FROM lab_results r JOIN lab_tests t ON t.id = r.test_id WHERE r.request_id = ? AND r.deleted_at IS NULL ORDER BY t.name", [id])
        : [{ label: String(row.label || "—"), amount: Number(row.total) }];
    return {
      reference: `R-${String(row.id).slice(0, 8).toUpperCase()}`,
      date: String(row.date),
      patientName: String(row.patientName),
      lines,
      total: Number(row.total),
      paid: Number(row.paid),
      method: row.method as string | null,
    };
  }

  async function output(html: string, action: "pdf" | "print" | "html", name: string, opts: { receipt?: boolean; landscape?: boolean } = {}) {
    if (action === "html") return { html };
    if (action === "print") {
      const settings = await core.getSettings();
      const deviceName = (opts.receipt ? settings.receiptPrinter : settings.documentPrinter) || undefined;
      return { printed: await options.output.print(html, { ...opts, receiptWidthMm: settings.receiptWidthMm, deviceName }) };
    }
    const path = await options.output.savePdf(html, `${name.replace(/[^\w.-]+/g, "_")}.pdf`, opts);
    if (path) await options.output.openPath(path);
    return { path };
  }

  const action = z.enum(["pdf", "print", "html"]);
  const column = z.object({ key: z.string().max(60), label: z.string().max(120), type: z.enum(["text", "money", "number", "date", "percent"]).optional() });

  router.register(coreMethods(router));
  router.register(resourceMethods());
  router.register(stockMethods());
  router.register(posMethods());
  router.register(invoiceMethods());
  router.register(crmMethods());
  router.register(hrMethods());
  router.register(financeMethods());
  router.register(payrollMethods());
  router.register(reportMethods());
  router.register(healthMethods());

  router.register({
    /* ---------------------------- Documents --------------------------- */
    "doc.invoice": method({
      module: "invoice",
      permission: "invoice.read",
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const invoice = await ctx.orm.select().from(t.invoices).where(eq(t.invoices.id, input.id)).get();
        if (!invoice || invoice.deletedAt) throw new AppError("NOT_FOUND");
        const customer = (await ctx.orm.select().from(t.customers).where(eq(t.customers.id, invoice.customerId)).get()) ?? null;
        const lines = ctx.db.all<Record<string, any>>("SELECT * FROM invoice_lines WHERE invoice_id = ? ORDER BY position", [invoice.id]).map((l) => ({
          ...l,
          quantity: Number(l.quantity),
          unitPrice: l.unit_price,
          discountBp: l.discount_bp,
          taxRate: l.tax_rate,
        }));
        const settings = await ctx.core.getSettings();
        const taxBreakdown = computeDocument(
          lines.map((l) => ({ quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), discountBp: Number(l.discountBp), taxRateBp: Number(l.taxRate) })),
          { cashPayment: false, stamp: settings.stampDuty },
        ).taxBreakdown;
        const html = invoiceHtml(await docContext(), { invoice, customer, lines, payments: [], taxBreakdown });
        await ctx.audit(`doc.invoice.${input.action}`, "invoices", invoice.id);
        return output(html, input.action, invoice.number ?? `draft-${invoice.id.slice(0, 8)}`);
      },
    }),
    /* ------------------------- Health documents ------------------------- */
    "doc.prescription": method({
      module: "clinic",
      permission: "clinic.read",
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const rx = ctx.db.get<Record<string, any>>("SELECT * FROM prescriptions WHERE id = ? AND deleted_at IS NULL", [input.id]);
        if (!rx) throw new AppError("NOT_FOUND");
        const html = prescriptionHtml(await docContext(), { rx, patient: patientDoc(ctx, rx.patient_id), practitioner: practitionerDoc(ctx, rx.practitioner_id) });
        await ctx.audit(`doc.prescription.${input.action}`, "prescriptions", rx.id);
        return output(html, input.action, `ordonnance-${rx.date}`);
      },
    }),
    "doc.certificate": method({
      module: "clinic",
      permission: "clinic.read",
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const c = ctx.db.get<Record<string, any>>(
          "SELECT id, date, kind, start_date AS startDate, rest_days AS restDays, details, patient_id, practitioner_id FROM certificates WHERE id = ? AND deleted_at IS NULL",
          [input.id],
        );
        if (!c) throw new AppError("NOT_FOUND");
        const html = certificateHtml(await docContext(), { cert: c, patient: patientDoc(ctx, c.patient_id), practitioner: practitionerDoc(ctx, c.practitioner_id) });
        await ctx.audit(`doc.certificate.${input.action}`, "certificates", c.id);
        return output(html, input.action, `certificat-${c.date}`);
      },
    }),
    "doc.labReport": method({
      module: "lab",
      permission: "lab.read",
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const detail = labRequestDetail(ctx, input.id);
        const html = labReportHtml(await docContext(), detail as never);
        await ctx.audit(`doc.labReport.${input.action}`, "lab_requests", input.id);
        return output(html, input.action, `analyses-${detail.request.reference ?? input.id.slice(0, 8)}`);
      },
    }),
    "doc.careReceipt": method({
      permission: ["care.read", "vet.read", "lab.read", "dental.read", "physio.read"],
      input: z.object({ resource: z.enum(["visits", "dental_treatments", "physio_sessions", "vet_visits", "lab_requests"]), id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const data = careReceiptData(ctx, input.resource, input.id);
        const html = careReceiptHtml(await docContext(), data);
        await ctx.audit(`doc.careReceipt.${input.action}`, input.resource, input.id);
        return output(html, input.action, `recu-${data.reference}`);
      },
    }),
    /* ---------------------------- Printers ---------------------------- */
    "printers.list": method({
      permission: "settings.read",
      input: noInput,
      handler: async () => options.output.listPrinters(),
    }),
    "printers.test": method({
      permission: "settings.write",
      input: z.object({ target: z.enum(["receipt", "document"]) }),
      handler: async (ctx, input) => {
        const html = testPageHtml(await docContext(), input.target === "receipt" ? (await ctx.core.getSettings()).receiptWidthMm : null);
        return output(html, "print", "test", { receipt: input.target === "receipt" });
      },
    }),
    "doc.receipt": method({
      module: "pos",
      permission: ["pos.read", "pos.sell"],
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const sale = ctx.db.get(
          `SELECT s.*, s.created_at AS createdAt, s.payment_method AS paymentMethod, s.amount_paid AS amountPaid, s.refund_of AS refundOf, u.display_name AS userName
           FROM sales s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
          [input.id],
        );
        if (!sale) throw new AppError("NOT_FOUND");
        const lines = ctx.db.all("SELECT name, quantity, discount_bp AS discountBp, total FROM sale_lines WHERE sale_id = ?", [input.id]);
        return output(receiptHtml(await docContext(), { sale, lines }), input.action, String(sale.reference), { receipt: true });
      },
    }),
    "doc.payslip": method({
      module: "payroll",
      permission: "payroll.read",
      input: z.object({ id: z.string().max(64), action }),
      handler: async (ctx, input) => {
        const slip = await ctx.orm.select().from(t.payslips).where(eq(t.payslips.id, input.id)).get();
        if (!slip) throw new AppError("NOT_FOUND");
        const run = await ctx.orm.select().from(t.payRuns).where(eq(t.payRuns.id, slip.payRunId)).get();
        const employee = await ctx.orm.select().from(t.employees).where(eq(t.employees.id, slip.employeeId)).get();
        if (!run || !employee) throw new AppError("NOT_FOUND");
        const shown = ctx.can("hr.sensitive") ? employee : { ...employee, nss: "", nin: "", bankAccount: "" };
        await ctx.audit(`doc.payslip.${input.action}`, "payslips", slip.id);
        return output(payslipHtml(await docContext(), { run, slip, employee: shown }), input.action, `bulletin-${run.period}-${employee.lastName}`);
      },
    }),
    "export.table": method({
      input: z.object({
        title: z.string().max(160),
        subtitle: z.string().max(300).default(""),
        columns: z.array(column).min(1).max(40),
        rows: z.array(z.record(z.string(), z.unknown())).max(50000),
        format: z.enum(["csv", "xlsx", "pdf", "print"]),
        fileName: z.string().max(120).default("export"),
      }),
      handler: async (ctx, input) => {
        const dc = await docContext();
        const columns = input.columns as TableColumn[];
        const safeName = input.fileName.replace(/[^\p{L}\p{N}._-]+/gu, "_") || "export";
        await ctx.audit("export", undefined, undefined, { title: input.title, format: input.format, rows: input.rows.length });
        if (input.format === "csv") {
          const path = await options.output.saveFile(toCsv(dc, columns, input.rows), `${safeName}.csv`, { name: "CSV", extensions: ["csv"] });
          return { path };
        }
        if (input.format === "xlsx") {
          const wb = new ExcelJS.Workbook();
          wb.creator = "Solvaryn";
          const ws = wb.addWorksheet(input.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " ") || "Export", {
            views: [{ state: "frozen", ySplit: 1, rightToLeft: dc.locale === "ar" }],
          });
          ws.columns = columns.map((c) => ({ header: c.label, key: c.key, width: Math.max(12, Math.min(48, c.label.length + 6)) }));
          for (const r of input.rows) {
            const out: Record<string, unknown> = {};
            for (const c of columns) {
              const v = r[c.key];
              out[c.key] =
                v === null || v === undefined
                  ? null
                  : c.type === "money"
                    ? Number(v) / 100
                    : c.type === "percent"
                      ? Number(v) / 10000
                      : c.type === "number"
                        ? Number(v)
                        : c.type === "date" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)
                          ? new Date(`${v.slice(0, 10)}T00:00:00Z`)
                          : typeof v === "boolean"
                            ? v
                            : String(v);
            }
            ws.addRow(out);
          }
          columns.forEach((c, i) => {
            const col = ws.getColumn(i + 1);
            if (c.type === "money") col.numFmt = "#,##0.00";
            if (c.type === "percent") col.numFmt = "0.00%";
            if (c.type === "date") col.numFmt = "dd/mm/yyyy";
          });
          ws.getRow(1).font = { bold: true };
          ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
          const buffer = Buffer.from(await wb.xlsx.writeBuffer());
          const path = await options.output.saveFile(buffer, `${safeName}.xlsx`, { name: "Excel", extensions: ["xlsx"] });
          return { path };
        }
        const html = tableHtml(dc, input.title, input.subtitle, columns, input.rows);
        return output(html, input.format === "print" ? "print" : "pdf", safeName, { landscape: columns.length > 7 });
      },
    }),

    /* ----------------------------- Backups ---------------------------- */
    "backup.list": method({
      permission: "backup.manage",
      input: noInput,
      handler: async () => ({ items: await backups.list(), directory: await backups.directory() }),
    }),
    "backup.create": method({
      permission: "backup.manage",
      allowReadOnly: true,
      input: noInput,
      handler: async (ctx) => {
        const r = await backups.create("manual");
        await ctx.audit("backup.create", "backups", r.id);
        return r;
      },
    }),
    "backup.delete": method({
      permission: "backup.manage",
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        await backups.remove(input.id);
        await ctx.audit("backup.delete", "backups", input.id);
        return true;
      },
    }),
    "backup.restore": method({
      permission: "backup.manage",
      input: z.object({ id: z.string().max(64).optional(), fromFile: z.boolean().default(false) }),
      handler: async (ctx, input) => {
        let file: string | null = null;
        if (input.fromFile) file = await options.output.chooseFile({ name: "Solvaryn backup", extensions: ["db", "sqlite"] });
        else if (input.id) file = (await backups.list()).find((b) => b.id === input.id)?.path ?? null;
        if (!file) return { restored: false };
        const actor = ctx.user;
        await backups.restore(file);
        router.session = null;
        await core.syncModuleVersions();
        await core.refreshModules();
        await core.audit(actor, "backup.restore", "backups", undefined, { file: BackupService.displayName(file) });
        options.onSessionChanged?.();
        return { restored: true };
      },
    }),
    "backup.chooseDirectory": method({
      permission: "backup.manage",
      input: noInput,
      handler: async () => {
        const dir = await options.output.chooseDirectory();
        if (dir) await core.saveSettings({ backupDir: dir });
        return { directory: dir };
      },
    }),
    "backup.openFolder": method({
      permission: "backup.manage",
      input: noInput,
      handler: async () => {
        await options.output.openPath(await backups.directory());
        return true;
      },
    }),

    /* --------------- Legacy demo data clean-up (no seeding) --------------- */
    "demo.status": method({
      permission: "settings.read",
      input: noInput,
      handler: async (ctx) => ({ present: await hasDemoData(ctx) }),
    }),
    "demo.remove": method({
      permission: "settings.write",
      mutates: true,
      input: noInput,
      handler: async (ctx) => removeDemo(ctx),
    }),

    /* ----------------------------- System ----------------------------- */
    "system.info": method({
      public: true,
      allowLocked: true,
      input: noInput,
      handler: async () => ({
        version: options.platform.appVersion,
        product: options.product,
        dataDir: options.platform.dataDir,
        dataFile: options.dataFile,
        machineId: core.machine,
        online: options.platform.isOnline(),
        pendingSync: await core.pendingSyncCount(),
        electron: process.versions.electron ?? null,
        node: process.versions.node,
      }),
    }),
    "system.openDataFolder": method({
      permission: "settings.write",
      input: noInput,
      handler: async () => {
        await options.output.openPath(options.platform.dataDir);
        return true;
      },
    }),
    "updates.check": method({
      permission: "settings.read",
      input: noInput,
      handler: async () => options.platform.checkForUpdates(),
    }),
    "updates.install": method({
      permission: "settings.write",
      input: noInput,
      handler: async () => {
        await options.platform.installUpdate();
        return true;
      },
    }),
    "sync.status": method({
      permission: "settings.read",
      input: noInput,
      handler: async () => {
        const settings = await core.getSettings();
        return {
          enabled: settings.syncEnabled,
          configured: Boolean(settings.syncUrl),
          pending: await core.pendingSyncCount(),
          online: options.platform.isOnline(),
        };
      },
    }),
  });

  /** Periodic checks: notifications and automatic backups. */
  async function runJobs(): Promise<void> {
    if (!(await core.isSetUp())) return;
    await router.runSystem(async (ctx) => {
      core.invalidate();
      await core.refreshModules();
      const active = core.activeModules();
      if (active.includes("stock")) await checkLowStock(ctx);
      if (active.includes("invoice")) await checkOverdueInvoices(ctx);
      if (active.includes("crm")) await checkDueActivities(ctx);
      if (active.includes("hr")) await checkPendingLeaves(ctx);
      if (active.includes("care")) await checkTodayAppointments(ctx);
      if (active.includes("pharmacy")) await checkExpiringLots(ctx);
      if (active.includes("vet")) await checkDueVaccines(ctx);
      const license = await core.licenseState();
      if (license.daysLeft !== null && license.daysLeft <= 15 && license.status !== "expired") {
        await core.notify({
          dedupeKey: `license:expiring:${license.expiresAt}:${license.daysLeft <= 3 ? "3" : "15"}`,
          module: "core",
          level: "warning",
          title: "notif.license.title",
          body: JSON.stringify({ key: "notif.license.body", days: license.daysLeft }),
          link: "/admin/license",
          permission: "license.manage",
        });
      }
    });
    await core.mutex.run(async () => {
      if (await backups.isDue()) await backups.create("auto");
    });
  }

  return { core, router, backups, runJobs, close: () => core.db.close() };
}

export type SolvarynApp = Awaited<ReturnType<typeof createApp>>;
