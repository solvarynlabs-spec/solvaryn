import { z } from "zod";
import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import * as t from "../db/schema";
import { method, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context, Core } from "../core/core";
import { registerResourceHooks } from "../core/resources";
import { roundMinor, todayIso } from "../../../shared/calc";

/* ------------------------------------------------------------------ */
/* Catalog rules                                                       */
/* ------------------------------------------------------------------ */

export function registerCatalogHooks(): void {
  registerResourceHooks("tax_rates", {
    afterSave: async (ctx, id, values) => {
      if (values.isDefault) {
        await ctx.orm.update(t.taxRates).set({ isDefault: false }).where(ne(t.taxRates.id, id));
      }
    },
    beforeDelete: async (ctx, existing) => {
      const used = await ctx.orm
        .select({ id: t.products.id })
        .from(t.products)
        .where(and(eq(t.products.taxRateId, existing.id as string), isNull(t.products.deletedAt)))
        .get();
      if (used) throw businessError("catalog.err.taxInUse");
    },
  });
  registerResourceHooks("categories", {
    beforeDelete: async (ctx, existing) => {
      const used = await ctx.orm
        .select({ id: t.products.id })
        .from(t.products)
        .where(and(eq(t.products.categoryId, existing.id as string), isNull(t.products.deletedAt)))
        .get();
      if (used) throw businessError("catalog.err.categoryInUse");
    },
  });
  registerResourceHooks("warehouses", {
    afterSave: async (ctx, id, values) => {
      if (values.isDefault) await ctx.orm.update(t.warehouses).set({ isDefault: false }).where(ne(t.warehouses.id, id));
    },
    beforeDelete: async (ctx, existing) => {
      const stocked = ctx.db.get(`SELECT 1 AS ok FROM stock_levels WHERE warehouse_id = ? AND quantity <> 0`, [existing.id]);
      if (stocked) throw businessError("stock.err.warehouseNotEmpty");
    },
  });
}

/* ------------------------------------------------------------------ */
/* Stock service (used by POS / Invoice integrations)                  */
/* ------------------------------------------------------------------ */

export async function defaultWarehouseId(ctx: Context): Promise<string> {
  const row =
    (await ctx.orm
      .select({ id: t.warehouses.id })
      .from(t.warehouses)
      .where(and(eq(t.warehouses.isDefault, true), isNull(t.warehouses.deletedAt)))
      .get()) ??
    (await ctx.orm.select({ id: t.warehouses.id }).from(t.warehouses).where(isNull(t.warehouses.deletedAt)).orderBy(asc(t.warehouses.createdAt)).get());
  if (!row) throw businessError("stock.err.noWarehouse");
  return row.id;
}

export function stockQuantity(ctx: Context, productId: string, warehouseId: string): number {
  const row = ctx.db.get<{ q: number }>("SELECT quantity AS q FROM stock_levels WHERE product_id = ? AND warehouse_id = ?", [
    productId,
    warehouseId,
  ]);
  return row?.q ?? 0;
}

async function changeLevel(ctx: Context, productId: string, warehouseId: string, delta: number, allowNegative: boolean): Promise<number> {
  const current = stockQuantity(ctx, productId, warehouseId);
  const next = Math.round((current + delta) * 1000) / 1000;
  if (next < 0 && !allowNegative) {
    const product = await ctx.orm.select({ name: t.products.name }).from(t.products).where(eq(t.products.id, productId)).get();
    throw businessError("stock.err.insufficient", { product: product?.name ?? productId, available: current });
  }
  ctx.db.run(
    `INSERT INTO stock_levels (product_id, warehouse_id, quantity, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(product_id, warehouse_id) DO UPDATE SET quantity = excluded.quantity, updated_at = excluded.updated_at`,
    [productId, warehouseId, next, ctx.nowIso()],
  );
  return next;
}

export interface MoveInput {
  kind: "in" | "out" | "transfer" | "adjustment";
  date: string;
  productId: string;
  warehouseId: string;
  toWarehouseId?: string | null;
  quantity: number;
  unitCost?: number | null;
  supplierId?: string | null;
  note?: string | null;
  source?: "manual" | "pos" | "invoice" | "inventory";
  sourceId?: string | null;
  reference?: string;
}

export async function recordMove(ctx: Context, input: MoveInput): Promise<string> {
  const product = await ctx.orm.select().from(t.products).where(eq(t.products.id, input.productId)).get();
  if (!product || product.deletedAt) throw new AppError("NOT_FOUND", "stock.err.product");
  const settings = await ctx.core.getSettings();
  // Automatic moves from sales respect the negative-stock setting; manual exits are always checked.
  const allowNegative = input.source === "manual" || input.source === "inventory" ? false : settings.allowNegativeStock;

  if (input.kind === "in") {
    if (input.quantity <= 0) throw businessError("stock.err.quantity");
    const totalQty = ctx.db.get<{ q: number }>("SELECT coalesce(sum(quantity),0) AS q FROM stock_levels WHERE product_id = ?", [input.productId])?.q ?? 0;
    if (input.unitCost != null && input.unitCost >= 0) {
      // Weighted average cost.
      const base = Math.max(0, totalQty);
      const newCost = base + input.quantity > 0 ? roundMinor((base * (product.cost ?? 0) + input.quantity * input.unitCost) / (base + input.quantity)) : input.unitCost;
      await ctx.orm.update(t.products).set({ cost: newCost }).where(eq(t.products.id, product.id));
    }
    await changeLevel(ctx, input.productId, input.warehouseId, input.quantity, true);
  } else if (input.kind === "out") {
    if (input.quantity <= 0) throw businessError("stock.err.quantity");
    await changeLevel(ctx, input.productId, input.warehouseId, -input.quantity, allowNegative);
  } else if (input.kind === "transfer") {
    if (input.quantity <= 0) throw businessError("stock.err.quantity");
    if (!input.toWarehouseId || input.toWarehouseId === input.warehouseId) throw businessError("stock.err.transferTarget");
    await changeLevel(ctx, input.productId, input.warehouseId, -input.quantity, false);
    await changeLevel(ctx, input.productId, input.toWarehouseId, input.quantity, true);
  } else {
    if (input.quantity === 0) throw businessError("stock.err.quantity");
    await changeLevel(ctx, input.productId, input.warehouseId, input.quantity, input.source !== "manual");
  }

  const id = newId();
  const reference = input.reference ?? (await ctx.core.nextNumber("stock_move", "MV"));
  await ctx.orm.insert(t.stockMoves).values({
    id,
    reference,
    date: input.date,
    kind: input.kind,
    productId: input.productId,
    warehouseId: input.warehouseId,
    toWarehouseId: input.toWarehouseId ?? null,
    quantity: input.quantity,
    unitCost: input.unitCost ?? product.cost ?? null,
    supplierId: input.supplierId ?? null,
    source: input.source ?? "manual",
    sourceId: input.sourceId ?? null,
    note: input.note ?? null,
    createdBy: ctx.userId,
  });
  await ctx.core.recordChange("stock_moves", id, "insert");
  return id;
}

/** Reverse every move produced by a source document (cancellation). */
export async function reverseMovesOf(ctx: Context, source: "pos" | "invoice", sourceId: string): Promise<void> {
  const moves = await ctx.orm
    .select()
    .from(t.stockMoves)
    .where(and(eq(t.stockMoves.source, source), eq(t.stockMoves.sourceId, sourceId), isNull(t.stockMoves.deletedAt)));
  for (const m of moves) {
    const delta = m.kind === "in" ? -m.quantity : m.kind === "out" ? m.quantity : -m.quantity;
    await recordMove(ctx, {
      kind: "adjustment",
      date: todayIso(),
      productId: m.productId,
      warehouseId: m.warehouseId,
      quantity: delta,
      source,
      sourceId: `${sourceId}:reversal`,
      note: `Reversal ${m.reference}`,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Integrations                                                        */
/* ------------------------------------------------------------------ */

export function registerStockSubscriptions(core: Core): void {
  core.events.on("pos.sale.completed", "stock", "pos", async (ctx, { saleId, warehouseId }) => {
    const wh = warehouseId ?? (await defaultWarehouseId(ctx));
    const sale = await ctx.orm.select().from(t.sales).where(eq(t.sales.id, saleId)).get();
    const lines = ctx.db.all<{ productId: string; quantity: number; trackStock: number }>(
      `SELECT sl.product_id AS productId, sl.quantity AS quantity, p.track_stock AS trackStock
       FROM sale_lines sl JOIN products p ON p.id = sl.product_id WHERE sl.sale_id = ?`,
      [saleId],
    );
    for (const l of lines) {
      if (!l.trackStock) continue;
      await recordMove(ctx, {
        kind: "out",
        date: sale?.date ?? todayIso(),
        productId: l.productId,
        warehouseId: wh,
        quantity: l.quantity,
        source: "pos",
        sourceId: saleId,
        note: sale?.reference,
      });
    }
  });

  core.events.on("pos.sale.refunded", "stock", "pos", async (ctx, { saleId, refundId, warehouseId }) => {
    const wh = warehouseId ?? (await defaultWarehouseId(ctx));
    const lines = ctx.db.all<{ productId: string; quantity: number; trackStock: number }>(
      `SELECT sl.product_id AS productId, sl.quantity AS quantity, p.track_stock AS trackStock
       FROM sale_lines sl JOIN products p ON p.id = sl.product_id WHERE sl.sale_id = ?`,
      [saleId],
    );
    for (const l of lines) {
      if (!l.trackStock) continue;
      await recordMove(ctx, {
        kind: "in",
        date: todayIso(),
        productId: l.productId,
        warehouseId: wh,
        quantity: l.quantity,
        source: "pos",
        sourceId: refundId,
        note: "Refund",
      });
    }
  });

  core.events.on("invoice.issued", "stock", "invoice", async (ctx, { invoiceId }) => {
    const invoice = await ctx.orm.select().from(t.invoices).where(eq(t.invoices.id, invoiceId)).get();
    if (!invoice || invoice.kind === "quote") return;
    const wh = await defaultWarehouseId(ctx);
    const lines = ctx.db.all<{ productId: string; quantity: number; trackStock: number }>(
      `SELECT il.product_id AS productId, il.quantity AS quantity, p.track_stock AS trackStock
       FROM invoice_lines il JOIN products p ON p.id = il.product_id WHERE il.invoice_id = ? AND il.product_id IS NOT NULL`,
      [invoiceId],
    );
    for (const l of lines) {
      if (!l.trackStock) continue;
      await recordMove(ctx, {
        kind: invoice.kind === "credit_note" ? "in" : "out",
        date: invoice.date,
        productId: l.productId,
        warehouseId: wh,
        quantity: l.quantity,
        source: "invoice",
        sourceId: invoiceId,
        note: invoice.number,
      });
    }
  });

  core.events.on("invoice.cancelled", "stock", "invoice", async (ctx, { invoiceId }) => {
    await reverseMovesOf(ctx, "invoice", invoiceId);
  });
}

/** Creates notifications for products at or below their minimum stock. */
export async function checkLowStock(ctx: Context): Promise<number> {
  const rows = ctx.db.all<{ id: string; name: string; qty: number; minStock: number }>(
    `SELECT p.id, p.name, coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id), 0) AS qty, p.min_stock AS minStock
     FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND p.min_stock > 0`,
  );
  let created = 0;
  const day = todayIso();
  for (const r of rows) {
    if (r.qty <= r.minStock) {
      const ok = await ctx.core.notify({
        dedupeKey: `lowstock:${r.id}:${day}`,
        module: "stock",
        level: "warning",
        title: "notif.lowStock.title",
        body: JSON.stringify({ key: "notif.lowStock.body", product: r.name, qty: r.qty, min: r.minStock }),
        link: "/stock",
        permission: "stock.read",
      });
      if (ok) created++;
    }
  }
  return created;
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optDate = dateStr.or(z.literal("")).default("");

export function stockMethods(): MethodMap {
  return {
    "stock.levels": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({
        search: z.string().max(100).default(""),
        warehouseId: z.string().max(64).default(""),
        lowOnly: z.boolean().default(false),
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(10000).default(25),
        sort: z.enum(["name", "sku", "quantity", "value"]).default("name"),
        dir: z.enum(["asc", "desc"]).default("asc"),
      }),
      handler: async (ctx, input) => {
        const params: unknown[] = [];
        const qtyExpr = input.warehouseId
          ? "coalesce((SELECT quantity FROM stock_levels sl WHERE sl.product_id = p.id AND sl.warehouse_id = ?), 0)"
          : "coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id), 0)";
        if (input.warehouseId) params.push(input.warehouseId);
        let where = "p.deleted_at IS NULL AND p.track_stock = 1";
        const whereParams: unknown[] = [];
        if (input.search) {
          where += " AND (p.name LIKE ? OR p.sku LIKE ? OR p.barcode LIKE ?)";
          const q = `%${input.search}%`;
          whereParams.push(q, q, q);
        }
        const base = `SELECT p.id, p.sku, p.name, p.unit, p.min_stock AS minStock, coalesce(p.cost,0) AS cost, ${qtyExpr} AS quantity FROM products p WHERE ${where}`;
        const outer = `SELECT *, CAST(round(quantity * cost) AS INTEGER) AS value, (quantity <= minStock AND minStock > 0) AS low FROM (${base})${input.lowOnly ? " WHERE quantity <= minStock" : ""}`;
        const all = [...params, ...whereParams];
        const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n FROM (${outer})`, all)?.n ?? 0;
        const totals = ctx.db.get<{ value: number; qty: number }>(`SELECT coalesce(sum(value),0) AS value, coalesce(sum(quantity),0) AS qty FROM (${outer})`, all);
        const order = input.sort === "name" || input.sort === "sku" ? `${input.sort} COLLATE NOCASE` : input.sort;
        const rows = ctx.db.all(`${outer} ORDER BY ${order} ${input.dir === "desc" ? "DESC" : "ASC"} LIMIT ? OFFSET ?`, [
          ...all,
          input.pageSize,
          (input.page - 1) * input.pageSize,
        ]);
        return { rows: rows.map((r) => ({ ...r, low: Boolean(r.low) })), total, totalValue: totals?.value ?? 0, totalQty: totals?.qty ?? 0 };
      },
    }),

    "stock.moves.list": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({
        search: z.string().max(100).default(""),
        kind: z.enum(["", "in", "out", "transfer", "adjustment"]).default(""),
        productId: z.string().max(64).default(""),
        from: optDate,
        to: optDate,
        page: z.number().int().min(1).default(1),
        pageSize: z.number().int().min(1).max(10000).default(25),
      }),
      handler: async (ctx, input) => {
        const where = ["m.deleted_at IS NULL"];
        const params: unknown[] = [];
        if (input.search) {
          where.push("(m.reference LIKE ? OR p.name LIKE ? OR p.sku LIKE ? OR m.note LIKE ?)");
          const q = `%${input.search}%`;
          params.push(q, q, q, q);
        }
        if (input.kind) {
          where.push("m.kind = ?");
          params.push(input.kind);
        }
        if (input.productId) {
          where.push("m.product_id = ?");
          params.push(input.productId);
        }
        if (input.from) {
          where.push("m.date >= ?");
          params.push(input.from);
        }
        if (input.to) {
          where.push("m.date <= ?");
          params.push(input.to);
        }
        const from = `FROM stock_moves m JOIN products p ON p.id = m.product_id
          JOIN warehouses w ON w.id = m.warehouse_id LEFT JOIN warehouses w2 ON w2.id = m.to_warehouse_id
          LEFT JOIN suppliers s ON s.id = m.supplier_id WHERE ${where.join(" AND ")}`;
        const total = ctx.db.get<{ n: number }>(`SELECT count(*) AS n ${from}`, params)?.n ?? 0;
        const rows = ctx.db.all(
          `SELECT m.id, m.reference, m.date, m.kind, m.quantity, m.unit_cost AS unitCost, m.source, m.note,
             p.name AS productName, p.sku, p.unit, w.name AS warehouseName, w2.name AS toWarehouseName, s.name AS supplierName
           ${from} ORDER BY m.date DESC, m.created_at DESC LIMIT ? OFFSET ?`,
          [...params, input.pageSize, (input.page - 1) * input.pageSize],
        );
        return { rows, total };
      },
    }),

    "stock.moves.create": method({
      module: "stock",
      permission: "stock.write",
      mutates: true,
      input: z.object({
        kind: z.enum(["in", "out", "transfer", "adjustment"]),
        date: dateStr,
        productId: z.string().min(1).max(64),
        warehouseId: z.string().min(1).max(64),
        toWarehouseId: z.string().max(64).optional().nullable(),
        quantity: z.number().refine((v) => Number.isFinite(v) && v !== 0, "number"),
        unitCost: z.number().int().min(0).optional().nullable(),
        supplierId: z.string().max(64).optional().nullable(),
        note: z.string().max(500).optional().nullable(),
      }),
      handler: async (ctx, input) => {
        const id = await recordMove(ctx, { ...input, supplierId: input.supplierId || null, toWarehouseId: input.toWarehouseId || null, source: "manual" });
        await ctx.audit("stock.move", "stock_moves", id, input);
        await checkLowStock(ctx);
        return { id };
      },
    }),

    "stock.inventories.list": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({ status: z.enum(["", "draft", "validated", "cancelled"]).default("") }),
      handler: async (ctx, input) => {
        return ctx.db.all(
          `SELECT i.id, i.reference, i.date, i.status, i.note, i.validated_at AS validatedAt, w.name AS warehouseName,
             (SELECT count(*) FROM inventory_lines l WHERE l.inventory_id = i.id) AS lineCount,
             (SELECT count(*) FROM inventory_lines l WHERE l.inventory_id = i.id AND l.counted IS NOT NULL) AS countedCount,
             (SELECT count(*) FROM inventory_lines l WHERE l.inventory_id = i.id AND l.counted IS NOT NULL AND l.counted <> l.expected) AS diffCount
           FROM inventories i JOIN warehouses w ON w.id = i.warehouse_id
           WHERE i.deleted_at IS NULL ${input.status ? "AND i.status = ?" : ""} ORDER BY i.date DESC, i.created_at DESC`,
          input.status ? [input.status] : [],
        );
      },
    }),

    "stock.inventories.create": method({
      module: "stock",
      permission: "stock.write",
      mutates: true,
      input: z.object({ warehouseId: z.string().min(1).max(64), date: dateStr, note: z.string().max(500).optional().nullable(), categoryId: z.string().max(64).optional().nullable() }),
      handler: async (ctx, input) => {
        const open = await ctx.orm
          .select({ id: t.inventories.id })
          .from(t.inventories)
          .where(and(eq(t.inventories.warehouseId, input.warehouseId), eq(t.inventories.status, "draft"), isNull(t.inventories.deletedAt)))
          .get();
        if (open) throw businessError("stock.err.inventoryOpen");
        const id = newId();
        const reference = await ctx.core.nextNumber("inventory", "INV");
        await ctx.orm.insert(t.inventories).values({ id, reference, date: input.date, warehouseId: input.warehouseId, note: input.note ?? null, createdBy: ctx.userId });
        const products = ctx.db.all<{ id: string }>(
          `SELECT id FROM products WHERE deleted_at IS NULL AND active = 1 AND track_stock = 1 ${input.categoryId ? "AND category_id = ?" : ""} ORDER BY name`,
          input.categoryId ? [input.categoryId] : [],
        );
        for (const p of products) {
          await ctx.orm.insert(t.inventoryLines).values({ id: newId(), inventoryId: id, productId: p.id, expected: stockQuantity(ctx, p.id, input.warehouseId) });
        }
        await ctx.audit("stock.inventory.create", "inventories", id, { lines: products.length });
        return { id };
      },
    }),

    "stock.inventories.get": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const header = ctx.db.get(
          `SELECT i.id, i.reference, i.date, i.status, i.note, i.warehouse_id AS warehouseId, i.validated_at AS validatedAt, w.name AS warehouseName FROM inventories i JOIN warehouses w ON w.id = i.warehouse_id WHERE i.id = ? AND i.deleted_at IS NULL`,
          [input.id],
        );
        if (!header) throw new AppError("NOT_FOUND");
        const lines = ctx.db.all(
          `SELECT l.id, l.product_id AS productId, l.expected, l.counted, p.name, p.sku, p.barcode, p.unit, coalesce(p.cost,0) AS cost
           FROM inventory_lines l JOIN products p ON p.id = l.product_id WHERE l.inventory_id = ? ORDER BY p.name COLLATE NOCASE`,
          [input.id],
        );
        return { header, lines };
      },
    }),

    "stock.inventories.count": method({
      module: "stock",
      permission: "stock.write",
      mutates: true,
      input: z.object({ inventoryId: z.string().max(64), counts: z.array(z.object({ lineId: z.string().max(64), counted: z.number().min(0).nullable() })).max(5000) }),
      handler: async (ctx, input) => {
        const inv = await ctx.orm.select().from(t.inventories).where(eq(t.inventories.id, input.inventoryId)).get();
        if (!inv || inv.status !== "draft") throw businessError("stock.err.inventoryClosed");
        for (const c of input.counts) {
          await ctx.orm
            .update(t.inventoryLines)
            .set({ counted: c.counted })
            .where(and(eq(t.inventoryLines.id, c.lineId), eq(t.inventoryLines.inventoryId, inv.id)));
        }
        return true;
      },
    }),

    "stock.inventories.validate": method({
      module: "stock",
      permission: "stock.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await ctx.orm.select().from(t.inventories).where(eq(t.inventories.id, input.id)).get();
        if (!inv || inv.status !== "draft") throw businessError("stock.err.inventoryClosed");
        const lines = await ctx.orm.select().from(t.inventoryLines).where(eq(t.inventoryLines.inventoryId, inv.id));
        let adjustments = 0;
        for (const l of lines) {
          if (l.counted === null) continue;
          // Compare with the live quantity (sales may have happened during the count).
          const live = stockQuantity(ctx, l.productId, inv.warehouseId);
          const delta = Math.round((l.counted - live) * 1000) / 1000;
          if (delta !== 0) {
            await recordMove(ctx, {
              kind: "adjustment",
              date: inv.date,
              productId: l.productId,
              warehouseId: inv.warehouseId,
              quantity: delta,
              source: "inventory",
              sourceId: inv.id,
              note: inv.reference,
            });
            adjustments++;
          }
        }
        await ctx.orm
          .update(t.inventories)
          .set({ status: "validated", validatedAt: ctx.nowIso(), validatedBy: ctx.userId })
          .where(eq(t.inventories.id, inv.id));
        await ctx.audit("stock.inventory.validate", "inventories", inv.id, { adjustments });
        return { adjustments };
      },
    }),

    "stock.inventories.cancel": method({
      module: "stock",
      permission: "stock.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const inv = await ctx.orm.select().from(t.inventories).where(eq(t.inventories.id, input.id)).get();
        if (!inv || inv.status !== "draft") throw businessError("stock.err.inventoryClosed");
        await ctx.orm.update(t.inventories).set({ status: "cancelled" }).where(eq(t.inventories.id, inv.id));
        await ctx.audit("stock.inventory.cancel", "inventories", inv.id);
        return true;
      },
    }),

    "stock.productHistory": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({ productId: z.string().max(64) }),
      handler: async (ctx, input) => {
        const levels = ctx.db.all(
          `SELECT w.name AS warehouseName, coalesce(sl.quantity,0) AS quantity FROM warehouses w
           LEFT JOIN stock_levels sl ON sl.warehouse_id = w.id AND sl.product_id = ? WHERE w.deleted_at IS NULL ORDER BY w.name`,
          [input.productId],
        );
        const moves = await ctx.orm
          .select()
          .from(t.stockMoves)
          .where(eq(t.stockMoves.productId, input.productId))
          .orderBy(desc(t.stockMoves.date), desc(t.stockMoves.createdAt))
          .limit(50);
        return { levels, moves };
      },
    }),

    "stock.summary": method({
      module: "stock",
      permission: "stock.read",
      input: z.object({}).default({}),
      handler: async (ctx) => {
        const row = ctx.db.get<{ value: number; low: number; products: number }>(
          `SELECT
             coalesce((SELECT CAST(sum(sl.quantity * coalesce(p.cost,0)) AS INTEGER) FROM stock_levels sl JOIN products p ON p.id = sl.product_id WHERE p.deleted_at IS NULL), 0) AS value,
             (SELECT count(*) FROM products p WHERE p.deleted_at IS NULL AND p.active = 1 AND p.track_stock = 1 AND p.min_stock > 0
                AND coalesce((SELECT sum(quantity) FROM stock_levels sl WHERE sl.product_id = p.id),0) <= p.min_stock) AS low,
             (SELECT count(*) FROM products p WHERE p.deleted_at IS NULL AND p.active = 1) AS products`,
        );
        return row ?? { value: 0, low: 0, products: 0 };
      },
    }),
  };
}

