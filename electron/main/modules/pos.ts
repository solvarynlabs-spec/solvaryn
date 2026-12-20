import { z } from "zod";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import * as t from "../db/schema";
import { method, noInput, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context } from "../core/core";
import { computeLine, todayIso } from "../../../shared/calc";

export const PAYMENT_METHODS = ["cash", "card", "cheque", "transfer"] as const;

async function currentSession(ctx: Context) {
  return ctx.orm
    .select()
    .from(t.cashSessions)
    .where(and(eq(t.cashSessions.userId, ctx.userId!), eq(t.cashSessions.status, "open")))
    .get();
}

export function sessionTotals(ctx: Context, sessionId: string) {
  const rows = ctx.db.all<{ method: string; total: number; count: number }>(
    `SELECT payment_method AS method, coalesce(sum(total),0) AS total, count(*) AS count FROM sales WHERE session_id = ? GROUP BY payment_method`,
    [sessionId],
  );
  const byMethod: Record<string, number> = {};
  let total = 0;
  for (const r of rows) {
    byMethod[r.method] = r.total;
    total += r.total;
  }
  const counts = ctx.db.get<{ sales: number; refunds: number }>(
    `SELECT sum(CASE WHEN refund_of IS NULL THEN 1 ELSE 0 END) AS sales, sum(CASE WHEN refund_of IS NOT NULL THEN 1 ELSE 0 END) AS refunds
     FROM sales WHERE session_id = ?`,
    [sessionId],
  );
  return { byMethod, total, count: counts?.sales ?? 0, refunds: counts?.refunds ?? 0 };
}

const lineInput = z.object({
  productId: z.string().min(1).max(64),
  quantity: z.number().positive().max(100000),
  discountBp: z.number().int().min(0).max(10000).default(0),
});

export function posMethods(): MethodMap {
  return {
    "pos.session.current": method({
      module: "pos",
      permission: ["pos.sell", "pos.session"],
      input: noInput,
      handler: async (ctx) => {
        const s = await currentSession(ctx);
        if (!s) return null;
        return { ...s, totals: sessionTotals(ctx, s.id) };
      },
    }),

    "pos.session.open": method({
      module: "pos",
      permission: "pos.session",
      mutates: true,
      input: z.object({ openingFloat: z.number().int().min(0), warehouseId: z.string().max(64).optional().nullable() }),
      handler: async (ctx, input) => {
        if (await currentSession(ctx)) throw businessError("pos.err.sessionOpen");
        const id = newId();
        const reference = await ctx.core.nextNumber("cash_session", "SES");
        await ctx.orm.insert(t.cashSessions).values({
          id,
          reference,
          userId: ctx.userId!,
          openingFloat: input.openingFloat,
          warehouseId: input.warehouseId || null,
        });
        await ctx.audit("pos.session.open", "cash_sessions", id, { openingFloat: input.openingFloat });
        return { id, reference };
      },
    }),

    "pos.session.close": method({
      module: "pos",
      permission: "pos.session",
      mutates: true,
      input: z.object({ countedCash: z.number().int().min(0), note: z.string().max(500).optional().nullable() }),
      handler: async (ctx, input) => {
        const s = await currentSession(ctx);
        if (!s) throw businessError("pos.err.noSession");
        const totals = sessionTotals(ctx, s.id);
        const expected = s.openingFloat + (totals.byMethod.cash ?? 0);
        await ctx.orm
          .update(t.cashSessions)
          .set({ status: "closed", closedAt: ctx.nowIso(), expectedCash: expected, countedCash: input.countedCash, note: input.note ?? null })
          .where(eq(t.cashSessions.id, s.id));
        await ctx.emit("pos.session.closed", { sessionId: s.id });
        await ctx.audit("pos.session.close", "cash_sessions", s.id, { expected, counted: input.countedCash, difference: input.countedCash - expected });
        return { id: s.id, expected, counted: input.countedCash, difference: input.countedCash - expected, totals };
      },
    }),

    "pos.session.list": method({
      module: "pos",
      permission: "pos.read",
      input: z.object({
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(1000).default(25),
        status: z.enum(["", "open", "closed"]).default(""),
      }),
      handler: async (ctx, input) => {
        const where = input.status ? "WHERE s.status = ?" : "";
        const params = input.status ? [input.status] : [];
        const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM cash_sessions s ${where}`, params)?.n ?? 0;
        const rows = ctx.db.all(
          `SELECT s.id, s.reference, s.status, s.opened_at AS openedAt, s.closed_at AS closedAt, s.opening_float AS openingFloat,
             s.expected_cash AS expectedCash, s.counted_cash AS countedCash, s.note, u.display_name AS userName,
             (SELECT coalesce(sum(total),0) FROM sales WHERE session_id = s.id) AS salesTotal,
             (SELECT count(*) FROM sales WHERE session_id = s.id AND refund_of IS NULL) AS salesCount
           FROM cash_sessions s JOIN users u ON u.id = s.user_id ${where}
           ORDER BY s.opened_at DESC LIMIT ? OFFSET ?`,
          [...params, input.pageSize, (input.page - 1) * input.pageSize],
        );
        return { rows, total };
      },
    }),

    "pos.products": method({
      module: "pos",
      permission: "pos.sell",
      input: z.object({ search: z.string().max(80).default(""), categoryId: z.string().max(64).default("") }),
      handler: async (ctx, input) => {
        const where = ["p.deleted_at IS NULL", "p.active = 1"];
        const params: unknown[] = [];
        if (input.search) {
          where.push("(p.name LIKE ? OR p.sku LIKE ? OR p.barcode = ?)");
          params.push(`%${input.search}%`, `%${input.search}%`, input.search);
        }
        if (input.categoryId) {
          where.push("p.category_id = ?");
          params.push(input.categoryId);
        }
        return ctx.db.all(
          `SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.price, p.track_stock AS trackStock, p.category_id AS categoryId,
             coalesce(tr.rate, 0) AS taxRate,
             (p.price + CAST(round(p.price * coalesce(tr.rate,0) / 10000.0) AS INTEGER)) AS priceTtc,
             coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id), 0) AS stockQty
           FROM products p LEFT JOIN tax_rates tr ON tr.id = p.tax_rate_id
           WHERE ${where.join(" AND ")} ORDER BY p.name COLLATE NOCASE LIMIT 300`,
          params,
        );
      },
    }),

    // Barcode reader / exact code entry: barcode first, then SKU.
    "pos.lookup": method({
      module: "pos",
      permission: "pos.sell",
      input: z.object({ code: z.string().trim().min(1).max(80) }),
      handler: async (ctx, input) => {
        const row = ctx.db.get(
          `SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.price, p.track_stock AS trackStock, p.category_id AS categoryId,
             coalesce(tr.rate, 0) AS taxRate,
             (p.price + CAST(round(p.price * coalesce(tr.rate,0) / 10000.0) AS INTEGER)) AS priceTtc,
             coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id), 0) AS stockQty
           FROM products p LEFT JOIN tax_rates tr ON tr.id = p.tax_rate_id
           WHERE p.deleted_at IS NULL AND p.active = 1 AND (p.barcode = ? OR lower(p.sku) = lower(?))
           ORDER BY (p.barcode = ?) DESC LIMIT 1`,
          [input.code, input.code, input.code],
        );
        return row ?? null;
      },
    }),

    "pos.sale.create": method({
      module: "pos",
      permission: "pos.sell",
      mutates: true,
      input: z.object({
        lines: z.array(lineInput).min(1).max(500),
        paymentMethod: z.enum(PAYMENT_METHODS),
        amountPaid: z.number().int().min(0),
        customerId: z.string().max(64).optional().nullable(),
      }),
      handler: async (ctx, input) => {
        const session = await currentSession(ctx);
        if (!session) throw businessError("pos.err.noSession");
        const ids = [...new Set(input.lines.map((l) => l.productId))];
        const products = await ctx.orm
          .select({ product: t.products, rate: t.taxRates.rate })
          .from(t.products)
          .innerJoin(t.taxRates, eq(t.taxRates.id, t.products.taxRateId))
          .where(and(inArray(t.products.id, ids), isNull(t.products.deletedAt)));
        const byId = new Map(products.map((p) => [p.product.id, p]));

        // Prices always come from the database, never from the renderer.
        const computed = input.lines.map((l) => {
          const p = byId.get(l.productId);
          if (!p || !p.product.active) throw businessError("pos.err.productUnavailable", { productId: l.productId });
          const totals = computeLine({ quantity: l.quantity, unitPrice: p.product.price, discountBp: l.discountBp, taxRateBp: p.rate });
          return { line: l, product: p.product, rate: p.rate, totals };
        });
        const subtotal = computed.reduce((s, c) => s + c.totals.net, 0);
        const discount = computed.reduce((s, c) => s + c.totals.discount, 0);
        const tax = computed.reduce((s, c) => s + c.totals.tax, 0);
        const total = subtotal + tax;
        if (input.paymentMethod === "cash" && input.amountPaid < total) throw businessError("pos.err.insufficientPayment");
        const amountPaid = input.paymentMethod === "cash" ? input.amountPaid : total;
        const settings = await ctx.core.getSettings();

        const id = newId();
        const reference = await ctx.core.nextNumber("pos_sale", settings.posPrefix);
        await ctx.orm.insert(t.sales).values({
          id,
          reference,
          sessionId: session.id,
          customerId: input.customerId || null,
          userId: ctx.userId!,
          date: todayIso(),
          subtotal,
          discount,
          tax,
          total,
          paymentMethod: input.paymentMethod,
          amountPaid,
          change: amountPaid - total,
        });
        for (const c of computed) {
          await ctx.orm.insert(t.saleLines).values({
            id: newId(),
            saleId: id,
            productId: c.product.id,
            name: c.product.name,
            quantity: c.line.quantity,
            unitPrice: c.product.price,
            discountBp: c.line.discountBp,
            taxRate: c.rate,
            net: c.totals.net,
            tax: c.totals.tax,
            total: c.totals.total,
          });
        }
        await ctx.emit("pos.sale.completed", { saleId: id, warehouseId: session.warehouseId });
        await ctx.audit("pos.sale", "sales", id, { reference, total, method: input.paymentMethod });
        await ctx.core.recordChange("sales", id, "insert");
        return { id, reference, total, change: amountPaid - total };
      },
    }),

    "pos.sales.list": method({
      module: "pos",
      permission: "pos.read",
      input: z.object({
        search: z.string().max(80).default(""),
        from: z.string().max(10).default(""),
        to: z.string().max(10).default(""),
        sessionId: z.string().max(64).default(""),
        paymentMethod: z.enum(["", ...PAYMENT_METHODS]).default(""),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(10000).default(25),
      }),
      handler: async (ctx, input) => {
        const where = ["1=1"];
        const params: unknown[] = [];
        if (input.search) {
          where.push("(s.reference LIKE ? OR c.name LIKE ?)");
          params.push(`%${input.search}%`, `%${input.search}%`);
        }
        if (input.from) {
          where.push("s.date >= ?");
          params.push(input.from);
        }
        if (input.to) {
          where.push("s.date <= ?");
          params.push(input.to);
        }
        if (input.sessionId) {
          where.push("s.session_id = ?");
          params.push(input.sessionId);
        }
        if (input.paymentMethod) {
          where.push("s.payment_method = ?");
          params.push(input.paymentMethod);
        }
        const from = `FROM sales s LEFT JOIN customers c ON c.id = s.customer_id JOIN users u ON u.id = s.user_id WHERE ${where.join(" AND ")}`;
        const agg = ctx.db.get<{ n: number; total: number }>(`SELECT count(*) AS n, coalesce(sum(s.total),0) AS total ${from}`, params);
        const rows = ctx.db.all(
          `SELECT s.id, s.reference, s.date, s.created_at AS createdAt, s.total, s.tax, s.payment_method AS paymentMethod, s.status,
             s.refund_of AS refundOf, c.name AS customerName, u.display_name AS userName
           ${from} ORDER BY s.created_at DESC LIMIT ? OFFSET ?`,
          [...params, input.pageSize, (input.page - 1) * input.pageSize],
        );
        return { rows, total: agg?.n ?? 0, amount: agg?.total ?? 0 };
      },
    }),

    "pos.sales.get": method({
      module: "pos",
      permission: ["pos.read", "pos.sell"],
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const sale = ctx.db.get(
          `SELECT s.id, s.reference, s.date, s.created_at AS createdAt, s.subtotal, s.discount, s.tax, s.total, s.payment_method AS paymentMethod,
             s.amount_paid AS amountPaid, s.change, s.status, s.refund_of AS refundOf, s.customer_id AS customerId,
             c.name AS customerName, u.display_name AS userName, cs.reference AS sessionReference
           FROM sales s LEFT JOIN customers c ON c.id = s.customer_id JOIN users u ON u.id = s.user_id
           JOIN cash_sessions cs ON cs.id = s.session_id WHERE s.id = ?`,
          [input.id],
        );
        if (!sale) throw new AppError("NOT_FOUND");
        const lines = await ctx.orm.select().from(t.saleLines).where(eq(t.saleLines.saleId, input.id));
        return { sale, lines };
      },
    }),

    "pos.sale.refund": method({
      module: "pos",
      permission: "pos.refund",
      mutates: true,
      input: z.object({ id: z.string().max(64), reason: z.string().trim().min(3).max(300) }),
      handler: async (ctx, input) => {
        const session = await currentSession(ctx);
        if (!session) throw businessError("pos.err.noSession");
        const sale = await ctx.orm.select().from(t.sales).where(eq(t.sales.id, input.id)).get();
        if (!sale) throw new AppError("NOT_FOUND");
        if (sale.status !== "completed" || sale.refundOf) throw businessError("pos.err.notRefundable");
        const lines = await ctx.orm.select().from(t.saleLines).where(eq(t.saleLines.saleId, sale.id));
        const refundId = newId();
        const settings = await ctx.core.getSettings();
        const reference = await ctx.core.nextNumber("pos_sale", settings.posPrefix);
        await ctx.orm.insert(t.sales).values({
          id: refundId,
          reference,
          sessionId: session.id,
          customerId: sale.customerId,
          userId: ctx.userId!,
          date: todayIso(),
          subtotal: -sale.subtotal,
          discount: -sale.discount,
          tax: -sale.tax,
          total: -sale.total,
          paymentMethod: sale.paymentMethod,
          amountPaid: -sale.total,
          change: 0,
          status: "completed",
          refundOf: sale.id,
        });
        for (const l of lines) {
          await ctx.orm.insert(t.saleLines).values({ ...l, id: newId(), saleId: refundId, quantity: -l.quantity, net: -l.net, tax: -l.tax, total: -l.total });
        }
        await ctx.orm.update(t.sales).set({ status: "refunded" }).where(eq(t.sales.id, sale.id));
        await ctx.emit("pos.sale.refunded", { saleId: sale.id, refundId, warehouseId: session.warehouseId });
        await ctx.audit("pos.refund", "sales", sale.id, { refund: reference, reason: input.reason, total: sale.total });
        return { id: refundId, reference };
      },
    }),

    "pos.recent": method({
      module: "pos",
      permission: "pos.sell",
      input: noInput,
      handler: async (ctx) => {
        const s = await currentSession(ctx);
        if (!s) return [];
        return ctx.orm
          .select({ id: t.sales.id, reference: t.sales.reference, total: t.sales.total, createdAt: t.sales.createdAt, status: t.sales.status, refundOf: t.sales.refundOf })
          .from(t.sales)
          .where(eq(t.sales.sessionId, s.id))
          .orderBy(desc(t.sales.createdAt))
          .limit(15);
      },
    }),
  };
}
