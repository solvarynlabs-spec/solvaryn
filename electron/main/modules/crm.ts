import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import * as t from "../db/schema";
import { method, noInput, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context } from "../core/core";
import { registerResourceHooks } from "../core/resources";
import { todayIso } from "../../../shared/calc";

export function registerCrmHooks(): void {
  registerResourceHooks("pipeline_stages", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get("SELECT 1 AS ok FROM opportunities WHERE stage_id = ? AND deleted_at IS NULL", [existing.id]);
      if (used) throw businessError("crm.err.stageInUse");
    },
  });
  registerResourceHooks("customers", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get(
        "SELECT 1 AS ok FROM invoices WHERE customer_id = ? AND deleted_at IS NULL AND status NOT IN ('draft','cancelled')",
        [existing.id],
      );
      if (used) throw businessError("customers.err.hasDocuments");
    },
  });
}

export async function checkDueActivities(ctx: Context): Promise<number> {
  const rows = ctx.db.all<{ id: string; subject: string; dueDate: string }>(
    "SELECT id, subject, due_date AS dueDate FROM activities WHERE deleted_at IS NULL AND done = 0 AND due_date <= ?",
    [todayIso()],
  );
  let n = 0;
  for (const r of rows) {
    const ok = await ctx.core.notify({
      dedupeKey: `activity:${r.id}`,
      module: "crm",
      level: r.dueDate < todayIso() ? "warning" : "info",
      title: "notif.activity.title",
      body: JSON.stringify({ key: "notif.activity.body", subject: r.subject, dueDate: r.dueDate }),
      link: "/crm/activities",
      permission: "crm.read",
    });
    if (ok) n++;
  }
  return n;
}

export function crmMethods(): MethodMap {
  return {
    "crm.pipeline": method({
      module: "crm",
      permission: "crm.read",
      input: noInput,
      handler: async (ctx) => {
        const stages = await ctx.orm.select().from(t.pipelineStages).where(isNull(t.pipelineStages.deletedAt)).orderBy(asc(t.pipelineStages.position));
        const opportunities = ctx.db.all(
          `SELECT o.id, o.title, o.amount, o.expected_close AS expectedClose, o.status, o.stage_id AS stageId, c.name AS customerName
           FROM opportunities o LEFT JOIN customers c ON c.id = o.customer_id
           WHERE o.deleted_at IS NULL AND o.status = 'open' ORDER BY o.expected_close`,
        );
        const closed = ctx.db.get<{ won: number; lost: number; wonAmount: number }>(
          `SELECT sum(status='won') AS won, sum(status='lost') AS lost, coalesce(sum(CASE WHEN status='won' THEN amount END),0) AS wonAmount
           FROM opportunities WHERE deleted_at IS NULL`,
        );
        return { stages, opportunities, closed };
      },
    }),

    "crm.opportunity.move": method({
      module: "crm",
      permission: "crm.write",
      mutates: true,
      input: z.object({ id: z.string().max(64), stageId: z.string().max(64) }),
      handler: async (ctx, input) => {
        const stage = await ctx.orm.select().from(t.pipelineStages).where(eq(t.pipelineStages.id, input.stageId)).get();
        if (!stage || stage.deletedAt) throw new AppError("NOT_FOUND");
        await ctx.orm.update(t.opportunities).set({ stageId: stage.id, updatedAt: ctx.nowIso() }).where(eq(t.opportunities.id, input.id));
        await ctx.audit("crm.opportunity.move", "opportunities", input.id, { stage: stage.name });
        return true;
      },
    }),

    "crm.opportunity.setStatus": method({
      module: "crm",
      permission: "crm.write",
      mutates: true,
      input: z.object({ id: z.string().max(64), status: z.enum(["open", "won", "lost"]) }),
      handler: async (ctx, input) => {
        await ctx.orm.update(t.opportunities).set({ status: input.status, updatedAt: ctx.nowIso() }).where(eq(t.opportunities.id, input.id));
        await ctx.audit(`crm.opportunity.${input.status}`, "opportunities", input.id);
        return true;
      },
    }),

    "crm.lead.convert": method({
      module: "crm",
      permission: ["crm.write"],
      mutates: true,
      input: z.object({ id: z.string().max(64), createOpportunity: z.boolean().default(true) }),
      handler: async (ctx, input) => {
        const lead = await ctx.orm.select().from(t.leads).where(and(eq(t.leads.id, input.id), isNull(t.leads.deletedAt))).get();
        if (!lead) throw new AppError("NOT_FOUND");
        if (lead.status === "converted") throw businessError("crm.err.alreadyConverted");
        const customerId = newId();
        const code = (await ctx.core.nextNumber("code:customers", "CLI")).replace(/-\d{4}-/, "-");
        await ctx.orm.insert(t.customers).values({
          id: customerId,
          code,
          kind: lead.company ? "company" : "individual",
          name: lead.company || lead.name,
          contactName: lead.company ? lead.name : null,
          email: lead.email,
          phone: lead.phone,
          notes: lead.notes,
          createdBy: ctx.userId,
        });
        let opportunityId: string | null = null;
        if (input.createOpportunity) {
          const stage = await ctx.orm.select().from(t.pipelineStages).where(isNull(t.pipelineStages.deletedAt)).orderBy(asc(t.pipelineStages.position)).get();
          if (stage) {
            opportunityId = newId();
            const close = new Date();
            close.setDate(close.getDate() + 30);
            await ctx.orm.insert(t.opportunities).values({
              id: opportunityId,
              title: lead.company || lead.name,
              customerId,
              stageId: stage.id,
              amount: lead.estimatedValue,
              expectedClose: close.toISOString().slice(0, 10),
              createdBy: ctx.userId,
            });
          }
        }
        await ctx.orm.update(t.leads).set({ status: "converted", convertedCustomerId: customerId }).where(eq(t.leads.id, lead.id));
        await ctx.audit("crm.lead.convert", "leads", lead.id, { customerId, opportunityId });
        return { customerId, opportunityId };
      },
    }),

    "crm.activity.toggle": method({
      module: "crm",
      permission: "crm.write",
      mutates: true,
      input: z.object({ id: z.string().max(64), done: z.boolean() }),
      handler: async (ctx, input) => {
        await ctx.orm.update(t.activities).set({ done: input.done, updatedAt: ctx.nowIso() }).where(eq(t.activities.id, input.id));
        return true;
      },
    }),

    "crm.calendar": method({
      module: "crm",
      permission: "crm.read",
      input: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      handler: async (ctx, input) => {
        return ctx.db.all(
          `SELECT a.id, a.kind, a.subject, a.due_date AS date, a.done, c.name AS customerName
           FROM activities a LEFT JOIN customers c ON c.id = a.customer_id
           WHERE a.deleted_at IS NULL AND a.due_date BETWEEN ? AND ? ORDER BY a.due_date`,
          [input.from, input.to],
        );
      },
    }),

    "customers.overview": method({
      permission: "customers.read",
      module: ["invoice", "crm", "pos"],
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const customer = await ctx.orm.select().from(t.customers).where(eq(t.customers.id, input.id)).get();
        if (!customer || customer.deletedAt) throw new AppError("NOT_FOUND");
        const invoices = ctx.isActive("invoice") && ctx.can("invoice.read")
          ? ctx.db.all(
              `SELECT id, kind, number, date, status, total, paid FROM invoices WHERE customer_id = ? AND deleted_at IS NULL ORDER BY date DESC LIMIT 20`,
              [input.id],
            )
          : null;
        const opportunities = ctx.isActive("crm") && ctx.can("crm.read")
          ? ctx.db.all(`SELECT id, title, amount, status, expected_close AS expectedClose FROM opportunities WHERE customer_id = ? AND deleted_at IS NULL`, [input.id])
          : null;
        const activities = ctx.isActive("crm") && ctx.can("crm.read")
          ? ctx.db.all(`SELECT id, kind, subject, due_date AS dueDate, done FROM activities WHERE customer_id = ? AND deleted_at IS NULL ORDER BY due_date DESC LIMIT 20`, [input.id])
          : null;
        const sales = ctx.isActive("pos") && ctx.can("pos.read")
          ? ctx.db.get(`SELECT count(*) AS count, coalesce(sum(total),0) AS total FROM sales WHERE customer_id = ?`, [input.id])
          : null;
        return { customer, invoices, opportunities, activities, sales };
      },
    }),
  };
}
