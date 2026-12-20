import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import * as t from "../db/schema";
import { method, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context } from "../core/core";
import { computeDocument, computeLine, todayIso } from "../../../shared/calc";

export const INVOICE_KINDS = ["quote", "invoice", "credit_note"] as const;
export type InvoiceKind = (typeof INVOICE_KINDS)[number];
export const INVOICE_PAYMENT_METHODS = ["cash", "transfer", "cheque", "card", "ccp"] as const;

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const lineSchema = z.object({
  productId: z.string().max(64).optional().nullable(),
  description: z.string().trim().min(1).max(500),
  quantity: z.number().refine((v) => Number.isFinite(v) && v > 0, "min").pipe(z.number().max(1_000_000)),
  unitPrice: z.number().int().min(0),
  discountBp: z.number().int().min(0).max(10000).default(0),
  taxRate: z.number().int().min(0).max(10000),
});

const saveSchema = z.object({
  id: z.string().max(64).optional(),
  kind: z.enum(INVOICE_KINDS),
  customerId: z.string().min(1).max(64),
  date: dateStr,
  dueDate: dateStr.or(z.literal("")).optional().nullable(),
  paymentMethod: z.enum(INVOICE_PAYMENT_METHODS),
  notes: z.string().max(2000).optional().nullable(),
  terms: z.string().max(2000).optional().nullable(),
  lines: z.array(lineSchema).min(1).max(300),
});

async function loadInvoice(ctx: Context, id: string) {
  const inv = await ctx.orm.select().from(t.invoices).where(and(eq(t.invoices.id, id), isNull(t.invoices.deletedAt))).get();
  if (!inv) throw new AppError("NOT_FOUND");
  return inv;
}

function prefixFor(kind: InvoiceKind, s: { invoicePrefix: string; quotePrefix: string; creditNotePrefix: string }): string {
  return kind === "invoice" ? s.invoicePrefix : kind === "quote" ? s.quotePrefix : s.creditNotePrefix;
}

async function writeLinesAndTotals(ctx: Context, invoiceId: string, kind: InvoiceKind, paymentMethod: string, lines: z.infer<typeof lineSchema>[]) {
  const settings = await ctx.core.getSettings();
  await ctx.orm.delete(t.invoiceLines).where(eq(t.invoiceLines.invoiceId, invoiceId));
  let position = 1;
  for (const l of lines) {
    const totals = computeLine({ quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxRateBp: l.taxRate });
    await ctx.orm.insert(t.invoiceLines).values({
      id: newId(),
      invoiceId,
      position: position++,
      productId: l.productId || null,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountBp: l.discountBp,
      taxRate: l.taxRate,
      net: totals.net,
      tax: totals.tax,
      total: totals.total,
    });
  }
  const doc = computeDocument(
    lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxRateBp: l.taxRate })),
    { cashPayment: paymentMethod === "cash" && kind !== "quote", stamp: settings.stampDuty },
  );
  await ctx.orm
    .update(t.invoices)
    .set({ subtotal: doc.subtotal, discount: doc.discount, tax: doc.tax, stampDuty: doc.stampDuty, total: doc.total, updatedAt: ctx.nowIso() })
    .where(eq(t.invoices.id, invoiceId));
  return doc;
}

async function assertProductsExist(ctx: Context, lines: { productId?: string | null }[]) {
  for (const l of lines) {
    if (!l.productId) continue;
    const p = ctx.db.get("SELECT 1 AS ok FROM products WHERE id = ? AND deleted_at IS NULL", [l.productId]);
    if (!p) throw new AppError("VALIDATION", "error.validation", { fields: { lines: "error.refMissing" } });
  }
}

async function copyDocument(ctx: Context, sourceId: string, kind: InvoiceKind): Promise<string> {
  const src = await loadInvoice(ctx, sourceId);
  const settings = await ctx.core.getSettings();
  const lines = await ctx.orm.select().from(t.invoiceLines).where(eq(t.invoiceLines.invoiceId, src.id)).orderBy(asc(t.invoiceLines.position));
  const id = newId();
  const date = todayIso();
  const due = new Date();
  due.setDate(due.getDate() + (kind === "quote" ? settings.quoteValidityDays : settings.paymentTermsDays));
  await ctx.orm.insert(t.invoices).values({
    id,
    kind,
    customerId: src.customerId,
    date,
    dueDate: due.toISOString().slice(0, 10),
    status: "draft",
    paymentMethod: src.paymentMethod,
    notes: src.notes,
    terms: src.terms,
    sourceId: src.id,
    createdBy: ctx.userId,
  });
  await writeLinesAndTotals(
    ctx,
    id,
    kind,
    src.paymentMethod,
    lines.map((l) => ({ productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxRate: l.taxRate })),
  );
  return id;
}

export async function checkOverdueInvoices(ctx: Context): Promise<number> {
  const rows = ctx.db.all<{ id: string; number: string; customer: string; remaining: number }>(
    `SELECT i.id, i.number, c.name AS customer, i.total - i.paid AS remaining FROM invoices i JOIN customers c ON c.id = i.customer_id
     WHERE i.deleted_at IS NULL AND i.kind = 'invoice' AND i.status IN ('issued','partial') AND i.due_date IS NOT NULL AND i.due_date < ?`,
    [todayIso()],
  );
  let n = 0;
  for (const r of rows) {
    const created = await ctx.core.notify({
      dedupeKey: `overdue:${r.id}:${todayIso().slice(0, 7)}`,
      module: "invoice",
      level: "warning",
      title: "notif.overdue.title",
      body: JSON.stringify({ key: "notif.overdue.body", number: r.number, customer: r.customer, remainingAmount: r.remaining }),
      link: `/invoices/${r.id}`,
      permission: "invoice.read",
    });
    if (created) n++;
  }
  return n;
}

export function invoiceMethods(): MethodMap {
  return {
    "invoice.list": method({
      module: "invoice",
      permission: "invoice.read",
      input: z.object({
        kind: z.enum(INVOICE_KINDS),
        search: z.string().max(80).default(""),
        status: z.string().max(20).default(""),
        customerId: z.string().max(64).default(""),
        from: z.string().max(10).default(""),
        to: z.string().max(10).default(""),
        overdue: z.boolean().default(false),
        sort: z.enum(["date", "number", "customer", "total", "dueDate", "status"]).default("date"),
        dir: z.enum(["asc", "desc"]).default("desc"),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(10000).default(25),
      }),
      handler: async (ctx, input) => {
        const where = ["i.deleted_at IS NULL", "i.kind = ?"];
        const params: unknown[] = [input.kind];
        if (input.search) {
          where.push("(i.number LIKE ? OR c.name LIKE ? OR i.notes LIKE ?)");
          const q = `%${input.search}%`;
          params.push(q, q, q);
        }
        if (input.status) {
          where.push("i.status = ?");
          params.push(input.status);
        }
        if (input.customerId) {
          where.push("i.customer_id = ?");
          params.push(input.customerId);
        }
        if (input.from) {
          where.push("i.date >= ?");
          params.push(input.from);
        }
        if (input.to) {
          where.push("i.date <= ?");
          params.push(input.to);
        }
        if (input.overdue) {
          where.push("i.status IN ('issued','partial') AND i.due_date < ?");
          params.push(todayIso());
        }
        const sortCol = { date: "i.date", number: "i.number", customer: "c.name COLLATE NOCASE", total: "i.total", dueDate: "i.due_date", status: "i.status" }[input.sort];
        const from = `FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE ${where.join(" AND ")}`;
        const agg = ctx.db.get<{ n: number; total: number; due: number }>(
          `SELECT count(*) AS n, coalesce(sum(i.total),0) AS total, coalesce(sum(CASE WHEN i.status IN ('issued','partial') THEN i.total - i.paid ELSE 0 END),0) AS due ${from}`,
          params,
        );
        const rows = ctx.db.all(
          `SELECT i.id, i.kind, i.number, i.date, i.due_date AS dueDate, i.status, i.total, i.paid, i.tax, i.subtotal,
             i.payment_method AS paymentMethod, c.name AS customerName, i.customer_id AS customerId
           ${from} ORDER BY ${sortCol} ${input.dir === "asc" ? "ASC" : "DESC"}, i.created_at DESC LIMIT ? OFFSET ?`,
          [...params, input.pageSize, (input.page - 1) * input.pageSize],
        );
        return { rows, total: agg?.n ?? 0, amount: agg?.total ?? 0, due: agg?.due ?? 0 };
      },
    }),

    "invoice.get": method({
      module: "invoice",
      permission: "invoice.read",
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const invoice = await loadInvoice(ctx, input.id);
        const customer = await ctx.orm.select().from(t.customers).where(eq(t.customers.id, invoice.customerId)).get();
        const lines = await ctx.orm.select().from(t.invoiceLines).where(eq(t.invoiceLines.invoiceId, invoice.id)).orderBy(asc(t.invoiceLines.position));
        const payments = await ctx.orm
          .select()
          .from(t.invoicePayments)
          .where(and(eq(t.invoicePayments.invoiceId, invoice.id), isNull(t.invoicePayments.deletedAt)))
          .orderBy(asc(t.invoicePayments.date));
        const source = invoice.sourceId
          ? await ctx.orm.select({ id: t.invoices.id, kind: t.invoices.kind, number: t.invoices.number }).from(t.invoices).where(eq(t.invoices.id, invoice.sourceId)).get()
          : null;
        const derived = await ctx.orm
          .select({ id: t.invoices.id, kind: t.invoices.kind, number: t.invoices.number, status: t.invoices.status })
          .from(t.invoices)
          .where(and(eq(t.invoices.sourceId, invoice.id), isNull(t.invoices.deletedAt)));
        const settings = await ctx.core.getSettings();
        const breakdown = computeDocument(
          lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxRateBp: l.taxRate })),
          { cashPayment: invoice.paymentMethod === "cash" && invoice.kind !== "quote", stamp: settings.stampDuty },
        ).taxBreakdown;
        return { invoice, customer, lines, payments, source, derived, taxBreakdown: breakdown };
      },
    }),

    "invoice.save": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: saveSchema,
      handler: async (ctx, input) => {
        const customer = await ctx.orm.select().from(t.customers).where(and(eq(t.customers.id, input.customerId), isNull(t.customers.deletedAt))).get();
        if (!customer) throw new AppError("VALIDATION", "error.validation", { fields: { customerId: "error.refMissing" } });
        await assertProductsExist(ctx, input.lines);
        if (input.dueDate && input.dueDate < input.date) throw new AppError("VALIDATION", "error.validation", { fields: { dueDate: "invoice.err.dueDate" } });
        let id = input.id;
        if (id) {
          const existing = await loadInvoice(ctx, id);
          if (existing.status !== "draft") throw businessError("invoice.err.notDraft");
          if (existing.kind !== input.kind) throw businessError("invoice.err.kind");
          await ctx.orm
            .update(t.invoices)
            .set({ customerId: input.customerId, date: input.date, dueDate: input.dueDate || null, paymentMethod: input.paymentMethod, notes: input.notes ?? null, terms: input.terms ?? null })
            .where(eq(t.invoices.id, id));
        } else {
          id = newId();
          await ctx.orm.insert(t.invoices).values({
            id,
            kind: input.kind,
            customerId: input.customerId,
            date: input.date,
            dueDate: input.dueDate || null,
            paymentMethod: input.paymentMethod,
            notes: input.notes ?? null,
            terms: input.terms ?? null,
            createdBy: ctx.userId,
          });
        }
        const totals = await writeLinesAndTotals(ctx, id, input.kind, input.paymentMethod, input.lines);
        await ctx.audit(input.id ? "invoice.update" : "invoice.create", "invoices", id, { kind: input.kind, total: totals.total });
        await ctx.core.recordChange("invoices", id, input.id ? "update" : "insert");
        return { id, totals };
      },
    }),

    "invoice.issue": method({
      module: "invoice",
      permission: "invoice.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        if (inv.status !== "draft") throw businessError("invoice.err.notDraft");
        const lineCount = ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM invoice_lines WHERE invoice_id = ?", [inv.id])?.n ?? 0;
        if (!lineCount) throw businessError("invoice.err.noLines");
        const settings = await ctx.core.getSettings();
        const number = await ctx.core.nextNumber(`doc:${inv.kind}`, prefixFor(inv.kind as InvoiceKind, settings), new Date(`${inv.date}T12:00:00`));
        const status = inv.kind === "quote" ? "sent" : "issued";
        await ctx.orm.update(t.invoices).set({ number, status, issuedAt: ctx.nowIso() }).where(eq(t.invoices.id, inv.id));
        if (inv.kind !== "quote") await ctx.emit("invoice.issued", { invoiceId: inv.id });
        await ctx.audit("invoice.issue", "invoices", inv.id, { number, total: inv.total });
        return { number };
      },
    }),

    "invoice.setQuoteStatus": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: z.object({ id: z.string().max(64), status: z.enum(["accepted", "rejected"]) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        if (inv.kind !== "quote" || !["sent", "accepted", "rejected"].includes(inv.status)) throw businessError("invoice.err.status");
        await ctx.orm.update(t.invoices).set({ status: input.status }).where(eq(t.invoices.id, inv.id));
        await ctx.audit(`invoice.quote.${input.status}`, "invoices", inv.id);
        return true;
      },
    }),

    "invoice.convertQuote": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const quote = await loadInvoice(ctx, input.id);
        if (quote.kind !== "quote" || !["sent", "accepted"].includes(quote.status)) throw businessError("invoice.err.status");
        const id = await copyDocument(ctx, quote.id, "invoice");
        await ctx.orm.update(t.invoices).set({ status: "invoiced" }).where(eq(t.invoices.id, quote.id));
        await ctx.audit("invoice.quote.convert", "invoices", quote.id, { invoice: id });
        return { id };
      },
    }),

    "invoice.creditNote": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        if (inv.kind !== "invoice" || !["issued", "partial", "paid"].includes(inv.status)) throw businessError("invoice.err.status");
        const id = await copyDocument(ctx, inv.id, "credit_note");
        await ctx.audit("invoice.creditNote", "invoices", inv.id, { creditNote: id });
        return { id };
      },
    }),

    "invoice.duplicate": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        const id = await copyDocument(ctx, inv.id, inv.kind as InvoiceKind);
        await ctx.orm.update(t.invoices).set({ sourceId: null }).where(eq(t.invoices.id, id));
        return { id };
      },
    }),

    "invoice.cancel": method({
      module: "invoice",
      permission: "invoice.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64), reason: z.string().trim().min(3).max(300) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        if (!["issued", "sent", "accepted"].includes(inv.status)) throw businessError("invoice.err.status");
        if (inv.paid > 0) throw businessError("invoice.err.hasPayments");
        await ctx.orm.update(t.invoices).set({ status: "cancelled" }).where(eq(t.invoices.id, inv.id));
        if (inv.kind !== "quote") await ctx.emit("invoice.cancelled", { invoiceId: inv.id });
        await ctx.audit("invoice.cancel", "invoices", inv.id, { reason: input.reason });
        return true;
      },
    }),

    "invoice.delete": method({
      module: "invoice",
      permission: "invoice.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.id);
        if (inv.status !== "draft") throw businessError("invoice.err.notDraft");
        await ctx.orm.update(t.invoices).set({ deletedAt: ctx.nowIso() }).where(eq(t.invoices.id, inv.id));
        await ctx.audit("invoice.delete", "invoices", inv.id);
        return true;
      },
    }),

    "invoice.payment.add": method({
      module: "invoice",
      permission: "invoice.payment",
      mutates: true,
      input: z.object({
        invoiceId: z.string().max(64),
        date: dateStr,
        amount: z.number().int().positive(),
        method: z.enum(INVOICE_PAYMENT_METHODS),
        reference: z.string().max(80).optional().nullable(),
        accountId: z.string().max(64).optional().nullable(),
      }),
      handler: async (ctx, input) => {
        const inv = await loadInvoice(ctx, input.invoiceId);
        if (!["invoice", "credit_note"].includes(inv.kind) || !["issued", "partial"].includes(inv.status)) throw businessError("invoice.err.status");
        const remaining = inv.total - inv.paid;
        if (input.amount > remaining) throw businessError("invoice.err.overpayment", { remaining });
        const id = newId();
        await ctx.orm.insert(t.invoicePayments).values({
          id,
          invoiceId: inv.id,
          date: input.date,
          amount: input.amount,
          method: input.method,
          reference: input.reference ?? null,
          accountId: input.accountId || null,
          createdBy: ctx.userId,
        });
        const paid = inv.paid + input.amount;
        await ctx.orm
          .update(t.invoices)
          .set({ paid, status: paid >= inv.total ? "paid" : "partial" })
          .where(eq(t.invoices.id, inv.id));
        await ctx.emit("invoice.payment.recorded", { invoiceId: inv.id, paymentId: id, accountId: input.accountId || null });
        await ctx.audit("invoice.payment", "invoices", inv.id, { amount: input.amount, method: input.method });
        return { id, paid, status: paid >= inv.total ? "paid" : "partial" };
      },
    }),

    "invoice.payment.delete": method({
      module: "invoice",
      permission: "invoice.payment",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const p = await ctx.orm.select().from(t.invoicePayments).where(eq(t.invoicePayments.id, input.id)).get();
        if (!p || p.deletedAt) throw new AppError("NOT_FOUND");
        const inv = await loadInvoice(ctx, p.invoiceId);
        await ctx.orm.update(t.invoicePayments).set({ deletedAt: ctx.nowIso() }).where(eq(t.invoicePayments.id, p.id));
        const paid = inv.paid - p.amount;
        await ctx.orm
          .update(t.invoices)
          .set({ paid, status: paid <= 0 ? "issued" : "partial" })
          .where(eq(t.invoices.id, inv.id));
        // Remove the finance entry created for this payment, if any.
        await ctx.orm
          .update(t.financeTransactions)
          .set({ deletedAt: ctx.nowIso() })
          .where(and(eq(t.financeTransactions.source, "invoice"), eq(t.financeTransactions.sourceId, p.id)));
        await ctx.audit("invoice.payment.delete", "invoices", inv.id, { amount: p.amount });
        return true;
      },
    }),
  };
}
