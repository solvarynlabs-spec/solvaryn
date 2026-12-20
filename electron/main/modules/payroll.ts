import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import * as t from "../db/schema";
import { method, noInput, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import { newId } from "../core/crypto";
import type { Context } from "../core/core";
import { computePayslip, type PayrollRules } from "../../../shared/calc";

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

async function loadRun(ctx: Context, id: string) {
  const run = await ctx.orm.select().from(t.payRuns).where(and(eq(t.payRuns.id, id), isNull(t.payRuns.deletedAt))).get();
  if (!run) throw new AppError("NOT_FOUND");
  return run;
}

function periodBounds(p: string): { start: string; end: string } {
  const [y, m] = p.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${p}-01`, end: `${p}-${String(last).padStart(2, "0")}` };
}

/** Approved unpaid leave days inside the period, per employee. */
function unpaidLeaveDays(ctx: Context, employeeId: string, p: string): number {
  const { start, end } = periodBounds(p);
  const row = ctx.db.get<{ d: number }>(
    `SELECT coalesce(sum(lr.days),0) AS d FROM leave_requests lr JOIN leave_types lt ON lt.id = lr.leave_type_id
     WHERE lr.employee_id = ? AND lr.status = 'approved' AND lr.deleted_at IS NULL AND lt.paid = 0
       AND lr.start_date >= ? AND lr.start_date <= ?`,
    [employeeId, start, end],
  );
  return row?.d ?? 0;
}

async function recomputeTotals(ctx: Context, runId: string) {
  const sums = ctx.db.get<{ gross: number; net: number; cost: number }>(
    `SELECT coalesce(sum(gross),0) AS gross, coalesce(sum(net),0) AS net, coalesce(sum(gross + employer_social),0) AS cost FROM payslips WHERE pay_run_id = ?`,
    [runId],
  );
  await ctx.orm
    .update(t.payRuns)
    .set({ totalGross: sums?.gross ?? 0, totalNet: sums?.net ?? 0, totalEmployerCost: sums?.cost ?? 0, updatedAt: ctx.nowIso() })
    .where(eq(t.payRuns.id, runId));
}

async function generatePayslips(ctx: Context, runId: string, p: string, rules: PayrollRules) {
  const { start, end } = periodBounds(p);
  const employees = ctx.db.all<{ id: string; baseSalary: number; cotisableBonus: number; nonCotisableAllowance: number; hireDate: string; endDate: string | null }>(
    `SELECT id, base_salary AS baseSalary, cotisable_bonus AS cotisableBonus, non_cotisable_allowance AS nonCotisableAllowance,
       hire_date AS hireDate, end_date AS endDate
     FROM employees WHERE deleted_at IS NULL AND hire_date <= ? AND (end_date IS NULL OR end_date >= ?) AND (status = 'active' OR end_date >= ?)`,
    [end, start, start],
  );
  const existing = new Map(
    (await ctx.orm.select().from(t.payslips).where(eq(t.payslips.payRunId, runId))).map((s) => [s.employeeId, s]),
  );
  for (const e of employees) {
    const prev = existing.get(e.id);
    const absenceDays = prev ? prev.absenceDays : unpaidLeaveDays(ctx, e.id, p);
    const input = {
      baseSalary: e.baseSalary,
      cotisableBonus: prev ? prev.cotisableBonus : e.cotisableBonus,
      nonCotisableAllowance: prev ? prev.nonCotisableAllowance : e.nonCotisableAllowance,
      daysWorked: rules.workingDaysPerMonth - absenceDays,
      absenceDays,
    };
    const r = computePayslip(input, rules);
    const values = {
      baseSalary: e.baseSalary,
      absenceDays,
      cotisableBonus: input.cotisableBonus,
      nonCotisableAllowance: input.nonCotisableAllowance,
      baseEarned: r.baseEarned,
      gross: r.gross,
      employeeSocial: r.employeeSocial,
      taxable: r.taxable,
      incomeTax: r.incomeTax,
      net: r.net,
      employerSocial: r.employerSocial,
    };
    if (prev) await ctx.orm.update(t.payslips).set(values).where(eq(t.payslips.id, prev.id));
    else await ctx.orm.insert(t.payslips).values({ id: newId(), payRunId: runId, employeeId: e.id, ...values });
    existing.delete(e.id);
  }
  // Employees no longer eligible are removed from the draft run.
  for (const stale of existing.values()) await ctx.orm.delete(t.payslips).where(eq(t.payslips.id, stale.id));
  await recomputeTotals(ctx, runId);
  return employees.length;
}

export function payrollMethods(): MethodMap {
  return {
    "payroll.runs.list": method({
      module: "payroll",
      permission: "payroll.read",
      input: noInput,
      handler: async (ctx) =>
        ctx.db.all(
          `SELECT r.id, r.period, r.status, r.total_gross AS totalGross, r.total_net AS totalNet, r.total_employer_cost AS totalEmployerCost,
             r.validated_at AS validatedAt, r.paid_at AS paidAt, (SELECT count(*) FROM payslips p WHERE p.pay_run_id = r.id) AS count
           FROM pay_runs r WHERE r.deleted_at IS NULL ORDER BY r.period DESC`,
        ),
    }),

    "payroll.run.create": method({
      module: "payroll",
      permission: "payroll.write",
      mutates: true,
      input: z.object({ period }),
      handler: async (ctx, input) => {
        const exists = await ctx.orm.select({ id: t.payRuns.id }).from(t.payRuns).where(and(eq(t.payRuns.period, input.period), isNull(t.payRuns.deletedAt))).get();
        if (exists) throw businessError("payroll.err.exists");
        const settings = await ctx.core.getSettings();
        const id = newId();
        await ctx.orm.insert(t.payRuns).values({ id, period: input.period, rules: JSON.stringify(settings.payroll), createdBy: ctx.userId });
        const count = await generatePayslips(ctx, id, input.period, settings.payroll);
        if (count === 0) throw businessError("payroll.err.noEmployees");
        await ctx.audit("payroll.run.create", "pay_runs", id, { period: input.period, count });
        return { id };
      },
    }),

    "payroll.run.get": method({
      module: "payroll",
      permission: "payroll.read",
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        const payslips = ctx.db.all(
          `SELECT p.id, p.pay_run_id AS payRunId, p.employee_id AS employeeId, p.base_salary AS baseSalary, p.absence_days AS absenceDays,
             p.cotisable_bonus AS cotisableBonus, p.non_cotisable_allowance AS nonCotisableAllowance, p.base_earned AS baseEarned,
             p.gross, p.employee_social AS employeeSocial, p.taxable, p.income_tax AS incomeTax, p.net, p.employer_social AS employerSocial,
             e.matricule, (e.last_name || ' ' || e.first_name) AS employeeName, e.position,
             d.name AS departmentName
           FROM payslips p JOIN employees e ON e.id = p.employee_id LEFT JOIN departments d ON d.id = e.department_id
           WHERE p.pay_run_id = ? ORDER BY employeeName COLLATE NOCASE`,
          [run.id],
        );
        const sums = ctx.db.get(
          `SELECT coalesce(sum(gross),0) AS gross, coalesce(sum(employee_social),0) AS employeeSocial, coalesce(sum(income_tax),0) AS incomeTax,
             coalesce(sum(net),0) AS net, coalesce(sum(employer_social),0) AS employerSocial FROM payslips WHERE pay_run_id = ?`,
          [run.id],
        );
        return { run: { ...run, rules: JSON.parse(run.rules) as PayrollRules }, payslips, sums };
      },
    }),

    "payroll.payslip.update": method({
      module: "payroll",
      permission: "payroll.write",
      mutates: true,
      input: z.object({
        id: z.string().max(64),
        absenceDays: z.number().min(0).max(31),
        cotisableBonus: z.number().int().min(0),
        nonCotisableAllowance: z.number().int().min(0),
      }),
      handler: async (ctx, input) => {
        const slip = await ctx.orm.select().from(t.payslips).where(eq(t.payslips.id, input.id)).get();
        if (!slip) throw new AppError("NOT_FOUND");
        const run = await loadRun(ctx, slip.payRunId);
        if (run.status !== "draft") throw businessError("payroll.err.notDraft");
        const rules = JSON.parse(run.rules) as PayrollRules;
        if (input.absenceDays > rules.workingDaysPerMonth) throw new AppError("VALIDATION", "error.validation", { fields: { absenceDays: "max" } });
        const r = computePayslip(
          { baseSalary: slip.baseSalary, cotisableBonus: input.cotisableBonus, nonCotisableAllowance: input.nonCotisableAllowance, absenceDays: input.absenceDays, daysWorked: rules.workingDaysPerMonth - input.absenceDays },
          rules,
        );
        await ctx.orm
          .update(t.payslips)
          .set({
            absenceDays: input.absenceDays,
            cotisableBonus: input.cotisableBonus,
            nonCotisableAllowance: input.nonCotisableAllowance,
            baseEarned: r.baseEarned,
            gross: r.gross,
            employeeSocial: r.employeeSocial,
            taxable: r.taxable,
            incomeTax: r.incomeTax,
            net: r.net,
            employerSocial: r.employerSocial,
          })
          .where(eq(t.payslips.id, slip.id));
        await recomputeTotals(ctx, run.id);
        await ctx.audit("payroll.payslip.update", "payslips", slip.id, input);
        return r;
      },
    }),

    "payroll.run.recompute": method({
      module: "payroll",
      permission: "payroll.write",
      mutates: true,
      input: z.object({ id: z.string().max(64), refreshRules: z.boolean().default(false) }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        if (run.status !== "draft") throw businessError("payroll.err.notDraft");
        let rules = JSON.parse(run.rules) as PayrollRules;
        if (input.refreshRules) {
          rules = (await ctx.core.getSettings()).payroll;
          await ctx.orm.update(t.payRuns).set({ rules: JSON.stringify(rules) }).where(eq(t.payRuns.id, run.id));
        }
        const count = await generatePayslips(ctx, run.id, run.period, rules);
        await ctx.audit("payroll.run.recompute", "pay_runs", run.id, { count });
        return { count };
      },
    }),

    "payroll.run.validate": method({
      module: "payroll",
      permission: "payroll.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        if (run.status !== "draft") throw businessError("payroll.err.notDraft");
        await ctx.orm.update(t.payRuns).set({ status: "validated", validatedAt: ctx.nowIso() }).where(eq(t.payRuns.id, run.id));
        await ctx.audit("payroll.run.validate", "pay_runs", run.id, { net: run.totalNet });
        return true;
      },
    }),

    "payroll.run.reopen": method({
      module: "payroll",
      permission: "payroll.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        if (run.status !== "validated") throw businessError("payroll.err.status");
        await ctx.orm.update(t.payRuns).set({ status: "draft", validatedAt: null }).where(eq(t.payRuns.id, run.id));
        await ctx.audit("payroll.run.reopen", "pay_runs", run.id);
        return true;
      },
    }),

    "payroll.run.pay": method({
      module: "payroll",
      permission: "payroll.validate",
      mutates: true,
      input: z.object({ id: z.string().max(64), accountId: z.string().max(64).optional().nullable() }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        if (run.status !== "validated") throw businessError("payroll.err.status");
        await ctx.orm.update(t.payRuns).set({ status: "paid", paidAt: ctx.nowIso() }).where(eq(t.payRuns.id, run.id));
        if (input.accountId) await ctx.emit("payroll.run.paid", { payRunId: run.id, accountId: input.accountId });
        await ctx.audit("payroll.run.pay", "pay_runs", run.id, { accountId: input.accountId ?? null });
        return true;
      },
    }),

    "payroll.run.delete": method({
      module: "payroll",
      permission: "payroll.write",
      mutates: true,
      input: z.object({ id: z.string().max(64) }),
      handler: async (ctx, input) => {
        const run = await loadRun(ctx, input.id);
        if (run.status !== "draft") throw businessError("payroll.err.notDraft");
        await ctx.orm.delete(t.payslips).where(eq(t.payslips.payRunId, run.id));
        await ctx.orm.update(t.payRuns).set({ deletedAt: ctx.nowIso() }).where(eq(t.payRuns.id, run.id));
        await ctx.audit("payroll.run.delete", "pay_runs", run.id);
        return true;
      },
    }),

    "payroll.simulate": method({
      module: "payroll",
      permission: "payroll.read",
      input: z.object({ baseSalary: z.number().int().min(0), cotisableBonus: z.number().int().min(0).default(0), nonCotisableAllowance: z.number().int().min(0).default(0), absenceDays: z.number().min(0).max(31).default(0) }),
      handler: async (ctx, input) => {
        const rules = (await ctx.core.getSettings()).payroll;
        return computePayslip({ ...input, daysWorked: rules.workingDaysPerMonth - input.absenceDays }, rules);
      },
    }),
  };
}
