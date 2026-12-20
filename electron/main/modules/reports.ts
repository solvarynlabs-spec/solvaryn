import { z } from "zod";
import { method, noInput, type MethodMap } from "../core/router";
import type { Context } from "../core/core";
import { todayIso } from "../../../shared/calc";

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const range = z.object({ from: dateStr, to: dateStr });

function shiftDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Revenue (excl. tax) by day or month from POS sales and issued invoices of active modules. */
function revenueSeries(ctx: Context, from: string, to: string, group: "day" | "month") {
  const key = group === "day" ? "date" : "substr(date,1,7)";
  const parts: string[] = [];
  const params: unknown[] = [];
  if (ctx.isActive("pos")) {
    parts.push(`SELECT ${key} AS period, subtotal AS pos, 0 AS invoice FROM sales WHERE date BETWEEN ? AND ?`);
    params.push(from, to);
  }
  if (ctx.isActive("invoice")) {
    parts.push(
      `SELECT ${key} AS period, 0 AS pos, CASE WHEN kind='credit_note' THEN -subtotal ELSE subtotal END AS invoice FROM invoices
       WHERE deleted_at IS NULL AND kind IN ('invoice','credit_note') AND status IN ('issued','partial','paid') AND date BETWEEN ? AND ?`,
    );
    params.push(from, to);
  }
  if (!parts.length) return [];
  return ctx.db.all<{ period: string; pos: number; invoice: number }>(
    `SELECT period, sum(pos) AS pos, sum(invoice) AS invoice FROM (${parts.join(" UNION ALL ")}) GROUP BY period ORDER BY period`,
    params,
  );
}

export function reportMethods(): MethodMap {
  return {
    "dashboard.summary": method({
      permission: "dashboard.read",
      input: noInput,
      handler: async (ctx) => {
        const today = todayIso();
        const monthStart = `${today.slice(0, 7)}-01`;
        const from30 = shiftDays(today, -29);
        const out: Record<string, unknown> = { modules: ctx.core.activeModules() };

        if (ctx.isActive("pos") && ctx.can("pos.read")) {
          out.pos = ctx.db.get(
            `SELECT coalesce(sum(CASE WHEN date = ? THEN total END),0) AS today,
               sum(CASE WHEN date = ? AND refund_of IS NULL THEN 1 ELSE 0 END) AS todayCount,
               coalesce(sum(CASE WHEN date >= ? THEN total END),0) AS month,
               (SELECT count(*) FROM cash_sessions WHERE status='open') AS openSessions
             FROM sales`,
            [today, today, monthStart],
          );
        }
        if (ctx.isActive("invoice") && ctx.can("invoice.read")) {
          out.invoice = ctx.db.get(
            `SELECT coalesce(sum(CASE WHEN status IN ('issued','partial') THEN total - paid END),0) AS receivable,
               coalesce(sum(CASE WHEN status IN ('issued','partial') AND due_date < ? THEN total - paid END),0) AS overdue,
               sum(CASE WHEN status IN ('issued','partial') AND due_date < ? THEN 1 ELSE 0 END) AS overdueCount,
               coalesce(sum(CASE WHEN date >= ? AND status IN ('issued','partial','paid') THEN total END),0) AS monthInvoiced,
               (SELECT count(*) FROM invoices WHERE deleted_at IS NULL AND kind='quote' AND status='sent') AS openQuotes
             FROM invoices WHERE deleted_at IS NULL AND kind = 'invoice'`,
            [today, today, monthStart],
          );
        }
        if (ctx.isActive("stock") && ctx.can("stock.read")) {
          out.stock = ctx.db.get(
            `SELECT coalesce((SELECT CAST(sum(sl.quantity * coalesce(p.cost,0)) AS INTEGER) FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE p.deleted_at IS NULL),0) AS value,
               (SELECT count(*) FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND p.min_stock > 0
                 AND coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id),0) <= p.min_stock) AS low,
               (SELECT count(*) FROM products WHERE deleted_at IS NULL AND active = 1) AS products`,
          );
          out.lowStock = ctx.db.all(
            `SELECT p.id, p.name, p.min_stock AS minStock, coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id),0) AS qty
             FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND p.min_stock > 0
               AND coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id),0) <= p.min_stock
             ORDER BY qty - p.min_stock LIMIT 6`,
          );
        }
        if (ctx.isActive("crm") && ctx.can("crm.read")) {
          out.crm = ctx.db.get(
            `SELECT coalesce((SELECT sum(o.amount * s.probability / 100) FROM opportunities o JOIN pipeline_stages s ON s.id = o.stage_id WHERE o.deleted_at IS NULL AND o.status='open'),0) AS weighted,
               (SELECT count(*) FROM opportunities WHERE deleted_at IS NULL AND status='open') AS open,
               (SELECT count(*) FROM leads WHERE deleted_at IS NULL AND status IN ('new','contacted','qualified')) AS leads,
               (SELECT count(*) FROM activities WHERE deleted_at IS NULL AND done = 0 AND due_date <= ?) AS dueActivities`,
            [today],
          );
        }
        if (ctx.isActive("hr") && ctx.can("hr.read")) {
          out.hr = ctx.db.get(
            `SELECT (SELECT count(*) FROM employees WHERE deleted_at IS NULL AND status='active') AS headcount,
               (SELECT count(*) FROM leave_requests WHERE deleted_at IS NULL AND status='pending') AS pendingLeaves,
               (SELECT count(*) FROM leave_requests WHERE deleted_at IS NULL AND status='approved' AND start_date <= ? AND end_date >= ?) AS onLeave`,
            [today, today],
          );
        }
        if (ctx.isActive("finance") && ctx.can("finance.read")) {
          out.finance = ctx.db.get(
            `SELECT coalesce((SELECT sum(opening_balance) FROM finance_accounts WHERE deleted_at IS NULL),0)
               + coalesce((SELECT sum(CASE WHEN kind='income' THEN amount ELSE -amount END) FROM finance_transactions WHERE deleted_at IS NULL),0) AS cash,
               coalesce((SELECT sum(amount) FROM finance_transactions WHERE deleted_at IS NULL AND kind='income' AND source <> 'transfer' AND date >= ?),0) AS monthIncome,
               coalesce((SELECT sum(amount) FROM finance_transactions WHERE deleted_at IS NULL AND kind='expense' AND source <> 'transfer' AND date >= ?),0) AS monthExpense`,
            [monthStart, monthStart],
          );
        }
        if (ctx.isActive("payroll") && ctx.can("payroll.read")) {
          out.payroll = ctx.db.get(
            `SELECT period, status, total_net AS totalNet, total_employer_cost AS totalEmployerCost FROM pay_runs WHERE deleted_at IS NULL ORDER BY period DESC LIMIT 1`,
          ) ?? null;
        }
        if (ctx.can("reports.read") || ctx.can("pos.read") || ctx.can("invoice.read")) {
          const series = revenueSeries(ctx, from30, today, "day");
          const map = new Map(series.map((s) => [s.period, s]));
          const days: { date: string; pos: number; invoice: number }[] = [];
          for (let i = 0; i < 30; i++) {
            const d = shiftDays(from30, i);
            const s = map.get(d);
            days.push({ date: d, pos: s?.pos ?? 0, invoice: s?.invoice ?? 0 });
          }
          out.revenue30 = days;
        }
        return out;
      },
    }),

    "reports.revenue": method({
      permission: "reports.read",
      module: "reports",
      input: range.extend({ group: z.enum(["day", "month"]).default("month") }),
      handler: async (ctx, input) => revenueSeries(ctx, input.from, input.to, input.group),
    }),

    "reports.topProducts": method({
      permission: "reports.read",
      module: "reports",
      input: range.extend({ limit: z.number().int().min(1).max(100).default(15) }),
      handler: async (ctx, input) => {
        const parts: string[] = [];
        const params: unknown[] = [];
        if (ctx.isActive("pos")) {
          parts.push(`SELECT sl.product_id AS productId, sl.name AS name, sl.quantity AS qty, sl.net AS revenue FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.date BETWEEN ? AND ?`);
          params.push(input.from, input.to);
        }
        if (ctx.isActive("invoice")) {
          parts.push(
            `SELECT il.product_id AS productId, il.description AS name, CASE WHEN i.kind='credit_note' THEN -il.quantity ELSE il.quantity END AS qty,
               CASE WHEN i.kind='credit_note' THEN -il.net ELSE il.net END AS revenue
             FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
             WHERE i.deleted_at IS NULL AND i.kind IN ('invoice','credit_note') AND i.status IN ('issued','partial','paid') AND i.date BETWEEN ? AND ? AND il.product_id IS NOT NULL`,
          );
          params.push(input.from, input.to);
        }
        if (!parts.length) return [];
        return ctx.db.all(
          `SELECT productId, (SELECT name FROM products WHERE id = productId) AS name, sum(qty) AS quantity, sum(revenue) AS revenue
           FROM (${parts.join(" UNION ALL ")}) GROUP BY productId ORDER BY revenue DESC LIMIT ?`,
          [...params, input.limit],
        );
      },
    }),

    "reports.receivables": method({
      permission: "reports.read",
      module: "invoice",
      input: noInput,
      handler: async (ctx) => {
        const today = todayIso();
        return ctx.db.all(
          `SELECT c.id AS customerId, c.name AS customerName,
             sum(CASE WHEN i.due_date IS NULL OR i.due_date >= ? THEN i.total - i.paid ELSE 0 END) AS current,
             sum(CASE WHEN i.due_date < ? AND julianday(?) - julianday(i.due_date) <= 30 THEN i.total - i.paid ELSE 0 END) AS d30,
             sum(CASE WHEN julianday(?) - julianday(i.due_date) BETWEEN 31 AND 60 THEN i.total - i.paid ELSE 0 END) AS d60,
             sum(CASE WHEN julianday(?) - julianday(i.due_date) BETWEEN 61 AND 90 THEN i.total - i.paid ELSE 0 END) AS d90,
             sum(CASE WHEN julianday(?) - julianday(i.due_date) > 90 THEN i.total - i.paid ELSE 0 END) AS older,
             sum(i.total - i.paid) AS total
           FROM invoices i JOIN customers c ON c.id = i.customer_id
           WHERE i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status IN ('issued','partial')
           GROUP BY c.id ORDER BY total DESC`,
          [today, today, today, today, today, today],
        );
      },
    }),

    "reports.vat": method({
      permission: "reports.read",
      module: "reports",
      input: range,
      handler: async (ctx, input) => {
        const parts: string[] = [];
        const params: unknown[] = [];
        if (ctx.isActive("pos")) {
          parts.push(`SELECT sl.tax_rate AS rate, sl.net AS base, sl.tax AS tax, 'pos' AS origin FROM sale_lines sl JOIN sales s ON s.id = sl.sale_id WHERE s.date BETWEEN ? AND ?`);
          params.push(input.from, input.to);
        }
        if (ctx.isActive("invoice")) {
          parts.push(
            `SELECT il.tax_rate AS rate, CASE WHEN i.kind='credit_note' THEN -il.net ELSE il.net END AS base,
               CASE WHEN i.kind='credit_note' THEN -il.tax ELSE il.tax END AS tax, 'invoice' AS origin
             FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
             WHERE i.deleted_at IS NULL AND i.kind IN ('invoice','credit_note') AND i.status IN ('issued','partial','paid') AND i.date BETWEEN ? AND ?`,
          );
          params.push(input.from, input.to);
        }
        const stamp = ctx.isActive("invoice")
          ? ctx.db.get<{ s: number }>(
              `SELECT coalesce(sum(stamp_duty),0) AS s FROM invoices WHERE deleted_at IS NULL AND kind='invoice' AND status IN ('issued','partial','paid') AND date BETWEEN ? AND ?`,
              [input.from, input.to],
            )?.s ?? 0
          : 0;
        if (!parts.length) return { rows: [], stampDuty: stamp };
        const rows = ctx.db.all(`SELECT rate, origin, sum(base) AS base, sum(tax) AS tax FROM (${parts.join(" UNION ALL ")}) GROUP BY rate, origin ORDER BY rate DESC, origin`, params);
        return { rows, stampDuty: stamp };
      },
    }),

    "reports.payroll": method({
      permission: "reports.read",
      module: "payroll",
      input: z.object({ year: z.number().int().min(2000).max(2100) }),
      handler: async (ctx, input) =>
        ctx.db.all(
          `SELECT r.period, r.status, count(p.id) AS headcount, coalesce(sum(p.gross),0) AS gross, coalesce(sum(p.employee_social),0) AS employeeSocial,
             coalesce(sum(p.income_tax),0) AS incomeTax, coalesce(sum(p.net),0) AS net, coalesce(sum(p.employer_social),0) AS employerSocial
           FROM pay_runs r LEFT JOIN payslips p ON p.pay_run_id = r.id
           WHERE r.deleted_at IS NULL AND substr(r.period,1,4) = ? GROUP BY r.id ORDER BY r.period`,
          [String(input.year)],
        ),
    }),

    "reports.stockValuation": method({
      permission: "reports.read",
      module: "stock",
      input: noInput,
      handler: async (ctx) =>
        ctx.db.all(
          `SELECT coalesce(c.name, '—') AS category, count(DISTINCT p.id) AS products, coalesce(sum(sl.quantity),0) AS quantity,
             CAST(coalesce(sum(sl.quantity * coalesce(p.cost,0)),0) AS INTEGER) AS value
           FROM products p LEFT JOIN categories c ON c.id = p.category_id LEFT JOIN stock_levels sl ON sl.product_id = p.id
           WHERE p.deleted_at IS NULL AND p.track_stock = 1 GROUP BY c.name ORDER BY value DESC`,
        ),
    }),
  };
}
