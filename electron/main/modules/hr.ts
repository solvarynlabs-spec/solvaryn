import { z } from "zod";
import { eq } from "drizzle-orm";
import * as t from "../db/schema";
import { method, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import type { Context } from "../core/core";
import { registerResourceHooks } from "../core/resources";
import { workingDaysBetween } from "../../../shared/calc";

export function registerHrHooks(): void {
  registerResourceHooks("employees", {
    beforeSave: async (_ctx, values, existing) => {
      const hire = (values.hireDate ?? existing?.hireDate) as string | undefined;
      const end = (values.endDate ?? existing?.endDate) as string | null | undefined;
      if (hire && end && end < hire) throw new AppError("VALIDATION", "error.validation", { fields: { endDate: "hr.err.endBeforeHire" } });
    },
  });
  registerResourceHooks("departments", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get("SELECT 1 AS ok FROM employees WHERE department_id = ? AND deleted_at IS NULL AND status = 'active'", [existing.id]);
      if (used) throw businessError("hr.err.departmentInUse");
    },
  });
  registerResourceHooks("leave_requests", {
    beforeSave: async (ctx, values, existing) => {
      if (existing && existing.status !== "pending") throw businessError("hr.err.leaveDecided");
      const start = (values.startDate ?? existing?.startDate) as string;
      const end = (values.endDate ?? existing?.endDate) as string;
      if (end < start) throw new AppError("VALIDATION", "error.validation", { fields: { endDate: "hr.err.endBeforeStart" } });
      const settings = await ctx.core.getSettings();
      const days = workingDaysBetween(start, end, settings.weekendDays);
      if (days <= 0) throw new AppError("VALIDATION", "error.validation", { fields: { endDate: "hr.err.noWorkingDays" } });
      const employeeId = (values.employeeId ?? existing?.employeeId) as string;
      const overlap = ctx.db.get(
        `SELECT 1 AS ok FROM leave_requests WHERE employee_id = ? AND deleted_at IS NULL AND status IN ('pending','approved')
         AND start_date <= ? AND end_date >= ? ${existing ? "AND id <> ?" : ""}`,
        existing ? [employeeId, end, start, existing.id] : [employeeId, end, start],
      );
      if (overlap) throw businessError("hr.err.leaveOverlap");
      values.days = days;
      if (!existing) values.status = "pending";
    },
    beforeDelete: async (_ctx, existing) => {
      if (existing.status === "approved") throw businessError("hr.err.leaveDecided");
    },
  });
}

export async function checkPendingLeaves(ctx: Context): Promise<number> {
  const row = ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM leave_requests WHERE deleted_at IS NULL AND status = 'pending'");
  const n = row?.n ?? 0;
  if (n > 0) {
    await ctx.core.notify({
      dedupeKey: `leaves:pending:${new Date().toISOString().slice(0, 10)}`,
      module: "hr",
      level: "info",
      title: "notif.leaves.title",
      body: JSON.stringify({ key: "notif.leaves.body", count: n }),
      link: "/hr/leaves",
      permission: "hr.approve",
    });
  }
  return n;
}

export function hrMethods(): MethodMap {
  return {
    "hr.leave.decide": method({
      module: "hr",
      permission: "hr.approve",
      mutates: true,
      input: z.object({ id: z.string().max(64), decision: z.enum(["approved", "rejected"]) }),
      handler: async (ctx, input) => {
        const leave = await ctx.orm.select().from(t.leaveRequests).where(eq(t.leaveRequests.id, input.id)).get();
        if (!leave || leave.deletedAt) throw new AppError("NOT_FOUND");
        if (leave.status !== "pending") throw businessError("hr.err.leaveDecided");
        await ctx.orm
          .update(t.leaveRequests)
          .set({ status: input.decision, decidedBy: ctx.userId, decidedAt: ctx.nowIso() })
          .where(eq(t.leaveRequests.id, leave.id));
        await ctx.audit(`hr.leave.${input.decision}`, "leave_requests", leave.id);
        return true;
      },
    }),

    "hr.leave.balances": method({
      module: "hr",
      permission: "hr.read",
      input: z.object({ year: z.number().int().min(2000).max(2100) }),
      handler: async (ctx, input) => {
        const y = String(input.year);
        return ctx.db.all(
          `SELECT e.id AS employeeId, (e.last_name || ' ' || e.first_name) AS employeeName, lt.id AS leaveTypeId, lt.name AS leaveType,
             lt.days_per_year AS entitled,
             coalesce((SELECT sum(days) FROM leave_requests lr WHERE lr.employee_id = e.id AND lr.leave_type_id = lt.id
               AND lr.status = 'approved' AND lr.deleted_at IS NULL AND substr(lr.start_date,1,4) = ?), 0) AS taken,
             coalesce((SELECT sum(days) FROM leave_requests lr WHERE lr.employee_id = e.id AND lr.leave_type_id = lt.id
               AND lr.status = 'pending' AND lr.deleted_at IS NULL AND substr(lr.start_date,1,4) = ?), 0) AS pending
           FROM employees e CROSS JOIN leave_types lt
           WHERE e.deleted_at IS NULL AND e.status = 'active' AND lt.deleted_at IS NULL AND lt.days_per_year > 0
           ORDER BY employeeName COLLATE NOCASE, lt.name`,
          [y, y],
        );
      },
    }),

    "hr.calendar": method({
      module: "hr",
      permission: "hr.read",
      input: z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
      handler: async (ctx, input) => {
        return ctx.db.all(
          `SELECT lr.id, lr.start_date AS startDate, lr.end_date AS endDate, lr.status, lr.days,
             (e.last_name || ' ' || e.first_name) AS employeeName, lt.name AS leaveType
           FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id JOIN leave_types lt ON lt.id = lr.leave_type_id
           WHERE lr.deleted_at IS NULL AND lr.status IN ('pending','approved') AND lr.start_date <= ? AND lr.end_date >= ?
           ORDER BY lr.start_date`,
          [input.to, input.from],
        );
      },
    }),

    "hr.summary": method({
      module: "hr",
      permission: "hr.read",
      input: z.object({}).default({}),
      handler: async (ctx) => {
        const today = new Date().toISOString().slice(0, 10);
        return ctx.db.get(
          `SELECT (SELECT count(*) FROM employees WHERE deleted_at IS NULL AND status = 'active') AS headcount,
             (SELECT count(*) FROM leave_requests WHERE deleted_at IS NULL AND status = 'pending') AS pendingLeaves,
             (SELECT count(*) FROM leave_requests WHERE deleted_at IS NULL AND status = 'approved' AND start_date <= ? AND end_date >= ?) AS onLeave,
             (SELECT count(*) FROM employees WHERE deleted_at IS NULL AND status = 'active' AND contract_type = 'cdd' AND end_date IS NOT NULL AND end_date <= date(?, '+30 day')) AS contractsEnding`,
          [today, today, today],
        );
      },
    }),
  };
}
