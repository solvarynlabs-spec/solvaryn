import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import * as t from "../db/schema";
import { method, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context, Core } from "../core/core";
import { registerResourceHooks } from "../core/resources";
import { todayIso } from "../../../shared/calc";

export function registerFinanceHooks(): void {
  registerResourceHooks("finance_transactions", {
    beforeSave: async (_ctx, values, existing) => {
      if (existing && existing.source !== "manual") throw businessError("finance.err.generated");
      if (!existing) values.source = "manual";
    },
    beforeDelete: async (_ctx, existing) => {
      if (existing.source !== "manual") throw businessError("finance.err.generated");
    },
  });
  registerResourceHooks("finance_accounts", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get("SELECT 1 AS ok FROM finance_transactions WHERE account_id = ? AND deleted_at IS NULL", [existing.id]);
      if (used) throw businessError("finance.err.accountInUse");
    },
  });
  registerResourceHooks("finance_categories", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get("SELECT 1 AS ok FROM finance_transactions WHERE category_id = ? AND deleted_at IS NULL", [existing.id]);
      if (used) throw businessError("finance.err.categoryInUse");
    },
  });
}

async function accountOfKind(ctx: Context, kinds: string[]): Promise<string | null> {
  for (const kind of kinds) {
    const row = await ctx.orm
      .select({ id: t.financeAccounts.id })
      .from(t.financeAccounts)
      .where(and(eq(t.financeAccounts.kind, kind), eq(t.financeAccounts.active, true), isNull(t.financeAccounts.deletedAt)))
      .orderBy(asc(t.financeAccounts.createdAt))
      .get();
    if (row) return row.id;
  }
  return null;
}

async function categoryNamed(ctx: Context, name: string, kind: "income" | "expense"): Promise<string> {
  const row = await ctx.orm
    .select({ id: t.financeCategories.id })
    .from(t.financeCategories)
    .where(and(eq(t.financeCategories.name, name), eq(t.financeCategories.kind, kind), isNull(t.financeCategories.deletedAt)))
    .get();
  if (row) return row.id;
  const id = newId();
  await ctx.orm.insert(t.financeCategories).values({ id, name, kind });
  return id;
}

export async function postTransaction(
  ctx: Context,
  tx: { date: string; kind: "income" | "expense"; accountId: string; categoryId?: string | null; label: string; amount: number; reference?: string | null; source: string; sourceId?: string | null; transferId?: string | null },
): Promise<string> {
  if (tx.amount === 0) return "";
  const id = newId();
  // Negative amounts (refunds) are posted as the opposite movement.
  const kind = tx.amount < 0 ? (tx.kind === "income" ? "expense" : "income") : tx.kind;
  await ctx.orm.insert(t.financeTransactions).values({
    id,
    date: tx.date,
    kind,
    accountId: tx.accountId,
    categoryId: tx.categoryId ?? null,
    label: tx.label,
    amount: Math.abs(tx.amount),
    reference: tx.reference ?? null,
    source: tx.source,
    sourceId: tx.sourceId ?? null,
    transferId: tx.transferId ?? null,
    createdBy: ctx.userId,
  });
  await ctx.core.recordChange("finance_transactions", id, "insert");
  return id;
}

export function registerFinanceSubscriptions(core: Core): void {
  core.events.on("pos.session.closed", "finance", "pos", async (ctx, { sessionId }) => {
    const session = await ctx.orm.select().from(t.cashSessions).where(eq(t.cashSessions.id, sessionId)).get();
    if (!session) return;
    const rows = ctx.db.all<{ method: string; total: number }>(
      "SELECT payment_method AS method, coalesce(sum(total),0) AS total FROM sales WHERE session_id = ? GROUP BY payment_method",
      [sessionId],
    );
    const category = await categoryNamed(ctx, "Ventes", "income");
    for (const r of rows) {
      const accountId = r.method === "cash" ? await accountOfKind(ctx, ["cash", "bank"]) : await accountOfKind(ctx, ["bank", "ccp", "cash"]);
      if (!accountId) continue;
      await postTransaction(ctx, {
        date: todayIso(),
        kind: "income",
        accountId,
        categoryId: category,
        label: `POS ${session.reference} (${r.method})`,
        amount: r.total,
        reference: session.reference,
        source: "pos",
        sourceId: sessionId,
      });
    }
  });

  core.events.on("invoice.payment.recorded", "finance", "invoice", async (ctx, { invoiceId, paymentId, accountId }) => {
    const inv = await ctx.orm.select().from(t.invoices).where(eq(t.invoices.id, invoiceId)).get();
    const pay = await ctx.orm.select().from(t.invoicePayments).where(eq(t.invoicePayments.id, paymentId)).get();
    if (!inv || !pay) return;
    const account = accountId ?? (pay.method === "cash" ? await accountOfKind(ctx, ["cash", "bank"]) : await accountOfKind(ctx, ["bank", "ccp", "cash"]));
    if (!account) return;
    const isCredit = inv.kind === "credit_note";
    const category = await categoryNamed(ctx, isCredit ? "Avoirs clients" : "Ventes", isCredit ? "expense" : "income");
    await postTransaction(ctx, {
      date: pay.date,
      kind: isCredit ? "expense" : "income",
      accountId: account,
      categoryId: category,
      label: `${inv.number ?? ""}`.trim() || "Invoice",
      amount: pay.amount,
      reference: pay.reference,
      source: "invoice",
      sourceId: paymentId,
    });
  });

  core.events.on("payroll.run.paid", "finance", "payroll", async (ctx, { payRunId, accountId }) => {
    const run = await ctx.orm.select().from(t.payRuns).where(eq(t.payRuns.id, payRunId)).get();
    if (!run) return;
    const sums = ctx.db.get<{ net: number; social: number; tax: number; employer: number }>(
      `SELECT coalesce(sum(net),0) AS net, coalesce(sum(employee_social),0) AS social, coalesce(sum(income_tax),0) AS tax, coalesce(sum(employer_social),0) AS employer
       FROM payslips WHERE pay_run_id = ?`,
      [payRunId],
    );
    if (!sums) return;
    const salaries = await categoryNamed(ctx, "Salaires", "expense");
    const charges = await categoryNamed(ctx, "Charges sociales", "expense");
    await postTransaction(ctx, { date: todayIso(), kind: "expense", accountId, categoryId: salaries, label: `Salaires ${run.period}`, amount: sums.net, source: "payroll", sourceId: payRunId });
    await postTransaction(ctx, {
      date: todayIso(),
      kind: "expense",
      accountId,
      categoryId: charges,
      label: `CNAS & IRG ${run.period}`,
      amount: sums.social + sums.tax + sums.employer,
      source: "payroll",
      sourceId: payRunId,
    });
  });
}

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export function financeMethods(): MethodMap {
  return {
    "finance.transfer": method({
      module: "finance",
      permission: "finance.write",
      mutates: true,
      input: z.object({
        fromAccountId: z.string().max(64),
        toAccountId: z.string().max(64),
        amount: z.number().int().positive(),
        date: dateStr,
        label: z.string().trim().min(1).max(160),
      }),
      handler: async (ctx, input) => {
        if (input.fromAccountId === input.toAccountId) throw businessError("finance.err.sameAccount");
        for (const id of [input.fromAccountId, input.toAccountId]) {
          const acc = await ctx.orm.select().from(t.financeAccounts).where(eq(t.financeAccounts.id, id)).get();
          if (!acc || acc.deletedAt) throw new AppError("NOT_FOUND");
        }
        const transferId = newId();
        await postTransaction(ctx, { date: input.date, kind: "expense", accountId: input.fromAccountId, label: input.label, amount: input.amount, source: "transfer", sourceId: transferId, transferId });
        await postTransaction(ctx, { date: input.date, kind: "income", accountId: input.toAccountId, label: input.label, amount: input.amount, source: "transfer", sourceId: transferId, transferId });
        await ctx.audit("finance.transfer", "finance_transactions", transferId, input);
        return { transferId };
      },
    }),

    "finance.summary": method({
      module: "finance",
      permission: "finance.read",
      input: z.object({ from: dateStr, to: dateStr }),
      handler: async (ctx, input) => {
        const accounts = ctx.db.all(
          `SELECT a.id, a.name, a.kind, a.opening_balance + coalesce((SELECT sum(CASE WHEN kind='income' THEN amount ELSE -amount END)
             FROM finance_transactions ft WHERE ft.account_id = a.id AND ft.deleted_at IS NULL), 0) AS balance
           FROM finance_accounts a WHERE a.deleted_at IS NULL ORDER BY a.name`,
        );
        const totals = ctx.db.get<{ income: number; expense: number }>(
          `SELECT coalesce(sum(CASE WHEN kind='income' THEN amount END),0) AS income, coalesce(sum(CASE WHEN kind='expense' THEN amount END),0) AS expense
           FROM finance_transactions WHERE deleted_at IS NULL AND source <> 'transfer' AND date BETWEEN ? AND ?`,
          [input.from, input.to],
        );
        const byCategory = ctx.db.all(
          `SELECT coalesce(c.name, '—') AS name, ft.kind, sum(ft.amount) AS amount FROM finance_transactions ft
           LEFT JOIN finance_categories c ON c.id = ft.category_id
           WHERE ft.deleted_at IS NULL AND ft.source <> 'transfer' AND ft.date BETWEEN ? AND ?
           GROUP BY c.name, ft.kind ORDER BY amount DESC`,
          [input.from, input.to],
        );
        const monthly = ctx.db.all(
          `SELECT substr(date,1,7) AS month,
             coalesce(sum(CASE WHEN kind='income' THEN amount END),0) AS income,
             coalesce(sum(CASE WHEN kind='expense' THEN amount END),0) AS expense
           FROM finance_transactions WHERE deleted_at IS NULL AND source <> 'transfer' AND date BETWEEN ? AND ?
           GROUP BY month ORDER BY month`,
          [input.from, input.to],
        );
        return { accounts, totals, byCategory, monthly };
      },
    }),
  };
}
