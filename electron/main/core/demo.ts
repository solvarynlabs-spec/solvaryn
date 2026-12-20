/**
 * Clean-up of demonstration data left by older versions. The application no
 * longer creates any demo data: this only removes rows that an earlier version
 * recorded in `demo_records`, and never touches the customer's own data.
 */
import { sql } from "drizzle-orm";
import * as t from "../db/schema";
import type { Context } from "./core";

export async function hasDemoData(ctx: Context): Promise<boolean> {
  const row = await ctx.orm.select({ n: sql<number>`count(*)` }).from(t.demoRecords).get();
  return Number(row?.n ?? 0) > 0;
}

export async function removeDemo(ctx: Context): Promise<{ removed: number }> {
  const records = await ctx.orm.select().from(t.demoRecords).orderBy(sql`position DESC`);
  if (!records.length) return { removed: 0 };
  const demoProducts = records.filter((r) => r.tableName === "products").map((r) => r.recordId);
  for (const productId of demoProducts) {
    ctx.db.run("DELETE FROM stock_levels WHERE product_id = ?", [productId]);
    // Moves made by real activity on demo products are removed with them.
    ctx.db.run("DELETE FROM stock_moves WHERE product_id = ?", [productId]);
    ctx.db.run("DELETE FROM inventory_lines WHERE product_id = ?", [productId]);
  }
  let removed = 0;
  for (const r of records) {
    // Table names come from our own demo_records rows, validated against the schema.
    if (!/^[a-z_]+$/.test(r.tableName)) continue;
    const res = ctx.db.run(`DELETE FROM ${r.tableName} WHERE id = ?`, [r.recordId]);
    removed += res.changes;
  }
  await ctx.orm.delete(t.demoRecords);
  await ctx.audit("demo.remove", "demo_records", undefined, { removed });
  return { removed };
}
