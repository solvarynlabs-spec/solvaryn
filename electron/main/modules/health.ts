/**
 * Solvaryn Santé: business rules shared by the six health editions
 * (Clinic, Dental, Pharmacy, Vet, Lab, Physio).
 */
import { z } from "zod";
import { method, type MethodMap } from "../core/router";
import { AppError, businessError } from "../core/errors";
import type { Context } from "../core/core";
import { registerResourceHooks } from "../core/resources";
import { newId } from "../core/crypto";
import { todayIso } from "../../../shared/calc";

const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ID = z.string().max(64);
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** FDI tooth numbers: permanent 11–48, deciduous 51–85. */
export function isValidTooth(n: number): boolean {
  const quadrant = Math.floor(n / 10);
  const pos = n % 10;
  if (quadrant >= 1 && quadrant <= 4) return pos >= 1 && pos <= 8;
  if (quadrant >= 5 && quadrant <= 8) return pos >= 1 && pos <= 5;
  return false;
}

/** Parses a lab value written with a comma or a dot. Returns null for text results. */
export function parseLabNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const v = String(value).trim().replace(",", ".");
  if (!/^[-+]?\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

/** Flag of a lab result against the reference range of its test. */
export function labFlag(value: string | null | undefined, refLow: number | null, refHigh: number | null): string | null {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const n = parseLabNumber(value);
  if (n === null) return null;
  if (refLow !== null && n < refLow) return "low";
  if (refHigh !== null && n > refHigh) return "high";
  return refLow === null && refHigh === null ? null : "normal";
}

function minutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

function assertPaidWithinFee(values: Record<string, unknown>, existing: Record<string, unknown> | null): void {
  const fee = Number(values.fee ?? existing?.fee ?? 0);
  const paid = Number(values.paid ?? existing?.paid ?? 0);
  if (paid > fee) throw new AppError("VALIDATION", "error.validation", { fields: { paid: "care.err.paidAboveFee" } });
}

function recomputeLabTotal(ctx: Context, requestId: string): void {
  ctx.db.run(
    `UPDATE lab_requests SET total = coalesce((SELECT sum(t.price) FROM lab_results r JOIN lab_tests t ON t.id = r.test_id
       WHERE r.request_id = ? AND r.deleted_at IS NULL), 0), updated_at = ? WHERE id = ?`,
    [requestId, ctx.nowIso(), requestId],
  );
}

function labRequestOrFail(ctx: Context, id: string): Record<string, any> {
  const req = ctx.db.get<Record<string, any>>("SELECT * FROM lab_requests WHERE id = ? AND deleted_at IS NULL", [id]);
  if (!req) throw new AppError("NOT_FOUND");
  return req;
}

export function registerHealthHooks(): void {
  registerResourceHooks("appointments", {
    beforeSave: async (ctx, values, existing) => {
      const time = String(values.time ?? existing?.time ?? "");
      if (!TIME_RE.test(time)) throw new AppError("VALIDATION", "error.validation", { fields: { time: "care.err.time" } });
      const status = String(values.status ?? existing?.status ?? "scheduled");
      const practitioner = (values.practitionerId ?? existing?.practitionerId) as string | null | undefined;
      if (!practitioner || status === "cancelled" || status === "no_show") return;
      const date = String(values.date ?? existing?.date);
      const duration = Number(values.duration ?? existing?.duration ?? 20);
      const start = minutes(time);
      const others = ctx.db.all<{ time: string; duration: number }>(
        `SELECT time, duration FROM appointments WHERE deleted_at IS NULL AND date = ? AND practitioner_id = ?
           AND status NOT IN ('cancelled','no_show') ${existing ? "AND id <> ?" : ""}`,
        existing ? [date, practitioner, existing.id] : [date, practitioner],
      );
      if (others.some((o) => start < minutes(o.time) + o.duration && minutes(o.time) < start + duration)) {
        throw businessError("care.err.slotTaken");
      }
    },
  });

  for (const resource of ["visits", "vet_visits"] as const) {
    registerResourceHooks(resource, { beforeSave: async (_ctx, values, existing) => assertPaidWithinFee(values, existing) });
  }

  registerResourceHooks("patients", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get(
        `SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM visits WHERE patient_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM appointments WHERE patient_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM dental_treatments WHERE patient_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM lab_requests WHERE patient_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM physio_plans WHERE patient_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM prescriptions WHERE patient_id = ?1 AND deleted_at IS NULL)`,
        [existing.id],
      );
      if (used) throw businessError("care.err.patientInUse");
    },
  });

  registerResourceHooks("animals", {
    beforeDelete: async (ctx, existing) => {
      const used = ctx.db.get(
        `SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM vet_visits WHERE animal_id = ?1 AND deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM vaccinations WHERE animal_id = ?1 AND deleted_at IS NULL)`,
        [existing.id],
      );
      if (used) throw businessError("vet.err.animalInUse");
    },
  });

  registerResourceHooks("dental_treatments", {
    beforeSave: async (ctx, values, existing) => {
      const tooth = values.tooth ?? existing?.tooth;
      if (tooth !== null && tooth !== undefined && !isValidTooth(Number(tooth))) {
        throw new AppError("VALIDATION", "error.validation", { fields: { tooth: "dental.err.tooth" } });
      }
      if (!existing && !values.fee && values.actId) {
        const act = ctx.db.get<{ price: number }>("SELECT price FROM dental_acts WHERE id = ?", [values.actId]);
        if (act) values.fee = act.price;
      }
      assertPaidWithinFee(values, existing);
    },
  });

  registerResourceHooks("dental_acts", {
    beforeDelete: async (ctx, existing) => {
      if (ctx.db.get("SELECT 1 AS ok FROM dental_treatments WHERE act_id = ? AND deleted_at IS NULL", [existing.id])) throw businessError("error.inUse");
    },
  });

  registerResourceHooks("medicine_lots", {
    beforeSave: async (_ctx, values, existing) => {
      const received = (values.receivedDate ?? existing?.receivedDate) as string | null | undefined;
      const expiry = (values.expiryDate ?? existing?.expiryDate) as string;
      if (received && expiry && expiry < received) {
        throw new AppError("VALIDATION", "error.validation", { fields: { expiryDate: "pharmacy.err.expiryBeforeReceipt" } });
      }
    },
  });

  registerResourceHooks("vaccinations", {
    beforeSave: async (_ctx, values, existing) => {
      const date = (values.date ?? existing?.date) as string;
      const next = (values.nextDue ?? existing?.nextDue) as string | null | undefined;
      if (next && next < date) throw new AppError("VALIDATION", "error.validation", { fields: { nextDue: "vet.err.nextBeforeDate" } });
    },
  });

  registerResourceHooks("lab_tests", {
    beforeSave: async (_ctx, values, existing) => {
      const low = (values.refLow ?? existing?.refLow) as number | null | undefined;
      const high = (values.refHigh ?? existing?.refHigh) as number | null | undefined;
      if (low !== null && low !== undefined && high !== null && high !== undefined && high < low) {
        throw new AppError("VALIDATION", "error.validation", { fields: { refHigh: "lab.err.range" } });
      }
    },
    beforeDelete: async (ctx, existing) => {
      if (ctx.db.get("SELECT 1 AS ok FROM lab_results WHERE test_id = ? AND deleted_at IS NULL", [existing.id])) throw businessError("error.inUse");
    },
  });

  registerResourceHooks("lab_requests", {
    beforeSave: async (_ctx, values, existing) => {
      const total = Number(existing?.total ?? 0);
      const paid = Number(values.paid ?? existing?.paid ?? 0);
      if (existing && paid > total) throw new AppError("VALIDATION", "error.validation", { fields: { paid: "care.err.paidAboveFee" } });
    },
    beforeDelete: async (ctx, existing) => {
      if (existing.status === "validated" || existing.status === "delivered") throw businessError("lab.err.locked");
      ctx.db.run("UPDATE lab_results SET deleted_at = ? WHERE request_id = ? AND deleted_at IS NULL", [ctx.nowIso(), existing.id]);
    },
  });

  registerResourceHooks("lab_results", {
    beforeSave: async (ctx, values, existing) => {
      const requestId = String(values.requestId ?? existing?.requestId);
      const req = labRequestOrFail(ctx, requestId);
      if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
      const test = ctx.db.get<{ ref_low: number | null; ref_high: number | null }>("SELECT ref_low, ref_high FROM lab_tests WHERE id = ?", [
        values.testId ?? existing?.testId,
      ]);
      values.flag = labFlag((values.value ?? existing?.value) as string | null, test?.ref_low ?? null, test?.ref_high ?? null);
    },
    afterSave: async (ctx, _id, values, existing) => {
      recomputeLabTotal(ctx, String(values.requestId ?? existing?.requestId));
    },
    beforeDelete: async (ctx, existing) => {
      const req = labRequestOrFail(ctx, String(existing.requestId));
      if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
      ctx.db.run(
        `UPDATE lab_requests SET total = coalesce((SELECT sum(t.price) FROM lab_results r JOIN lab_tests t ON t.id = r.test_id
           WHERE r.request_id = ? AND r.deleted_at IS NULL AND r.id <> ?), 0), updated_at = ? WHERE id = ?`,
        [req.id, existing.id, ctx.nowIso(), req.id],
      );
    },
  });

  registerResourceHooks("physio_sessions", {
    beforeSave: async (ctx, values, existing) => {
      const planId = String(values.planId ?? existing?.planId);
      const plan = ctx.db.get<{ session_fee: number; status: string }>("SELECT session_fee, status FROM physio_plans WHERE id = ? AND deleted_at IS NULL", [planId]);
      if (!plan) throw new AppError("NOT_FOUND");
      if (!existing && plan.status !== "active") throw businessError("physio.err.planClosed");
      if (!existing && (values.fee === undefined || values.fee === null || values.fee === 0)) values.fee = plan.session_fee;
      assertPaidWithinFee(values, existing);
    },
    afterSave: async (ctx, _id, values, existing) => {
      const planId = String(values.planId ?? existing?.planId);
      ctx.db.run(
        `UPDATE physio_plans SET status = 'completed', updated_at = ? WHERE id = ? AND status = 'active'
           AND sessions_prescribed <= (SELECT count(*) FROM physio_sessions WHERE plan_id = ? AND deleted_at IS NULL)`,
        [ctx.nowIso(), planId, planId],
      );
    },
  });
}

/* ------------------------------ Notifications ------------------------------ */

export async function checkExpiringLots(ctx: Context): Promise<number> {
  const today = todayIso();
  const row = ctx.db.get<{ n: number }>(
    "SELECT count(*) AS n FROM medicine_lots WHERE deleted_at IS NULL AND quantity > 0 AND expiry_date <= date(?, '+90 day')",
    [today],
  );
  const n = row?.n ?? 0;
  if (n > 0) {
    await ctx.core.notify({
      dedupeKey: `lots:expiring:${today}`,
      module: "pharmacy",
      level: "warning",
      title: "notif.lots.title",
      body: JSON.stringify({ key: "notif.lots.body", count: n }),
      link: "/pharmacy/expiry",
      permission: "pharmacy.read",
    });
  }
  return n;
}

export async function checkDueVaccines(ctx: Context): Promise<number> {
  const today = todayIso();
  const row = ctx.db.get<{ n: number }>(
    `SELECT count(*) AS n FROM vaccinations v JOIN animals a ON a.id = v.animal_id
     WHERE v.deleted_at IS NULL AND a.deleted_at IS NULL AND v.next_due IS NOT NULL AND v.next_due <= date(?, '+7 day')
       AND NOT EXISTS (SELECT 1 FROM vaccinations w WHERE w.animal_id = v.animal_id AND w.vaccine = v.vaccine AND w.date > v.date AND w.deleted_at IS NULL)`,
    [today],
  );
  const n = row?.n ?? 0;
  if (n > 0) {
    await ctx.core.notify({
      dedupeKey: `vaccines:due:${today}`,
      module: "vet",
      level: "info",
      title: "notif.vaccines.title",
      body: JSON.stringify({ key: "notif.vaccines.body", count: n }),
      link: "/vet/vaccinations",
      permission: "vet.read",
    });
  }
  return n;
}

export async function checkTodayAppointments(ctx: Context): Promise<number> {
  const today = todayIso();
  const n = ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM appointments WHERE deleted_at IS NULL AND date = ? AND status IN ('scheduled','confirmed')", [today])?.n ?? 0;
  if (n > 0) {
    await ctx.core.notify({
      dedupeKey: `appointments:${today}`,
      module: "care",
      level: "info",
      title: "notif.appointments.title",
      body: JSON.stringify({ key: "notif.appointments.body", count: n }),
      link: "/care/agenda",
      permission: "care.read",
    });
  }
  return n;
}

/** Lab request with its patient and results (used by the screen and the printed report). */
export function labRequestDetail(ctx: Context, id: string) {
  const req = labRequestOrFail(ctx, id);
  const patient = ctx.db.get(
    "SELECT id, file_number AS fileNumber, last_name AS lastName, first_name AS firstName, gender, birth_date AS birthDate, phone FROM patients WHERE id = ?",
    [req.patient_id],
  );
  const results = ctx.db.all(
    `SELECT r.id, r.value, r.flag, r.comment, t.id AS testId, t.code, t.name, t.section, t.unit, t.ref_low AS refLow, t.ref_high AS refHigh,
       t.ref_text AS refText, t.price
     FROM lab_results r JOIN lab_tests t ON t.id = r.test_id WHERE r.request_id = ? AND r.deleted_at IS NULL ORDER BY t.section, t.name`,
    [req.id],
  );
  return {
    request: {
      id: req.id,
      reference: req.reference,
      date: req.date,
      prescriber: req.prescriber,
      urgent: req.urgent === 1,
      status: req.status,
      total: req.total,
      paid: req.paid,
      notes: req.notes,
      validatedAt: req.validated_at,
    },
    patient,
    results,
  };
}

/* ---------------------------------- RPC ----------------------------------- */

export function healthMethods(): MethodMap {
  return {
    "care.agenda": method({
      module: "care",
      permission: "care.read",
      input: z.object({ from: ISO, to: ISO, practitionerId: ID.optional() }),
      handler: async (ctx, input) => {
        const params: unknown[] = [input.from, input.to];
        let extra = "";
        if (input.practitionerId) {
          extra = " AND a.practitioner_id = ?";
          params.push(input.practitionerId);
        }
        return ctx.db.all(
          `SELECT a.id, a.date, a.time, a.duration, a.status, a.reason, a.patient_id AS patientId, a.practitioner_id AS practitionerId,
             (p.last_name || ' ' || p.first_name) AS patientName, p.phone AS patientPhone, p.file_number AS fileNumber, pr.name AS practitionerName
           FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN practitioners pr ON pr.id = a.practitioner_id
           WHERE a.deleted_at IS NULL AND a.date >= ? AND a.date <= ?${extra}
           ORDER BY a.date, a.time`,
          params,
        );
      },
    }),

    "care.appointment.status": method({
      module: "care",
      permission: "care.write",
      mutates: true,
      input: z.object({ id: ID, status: z.enum(["scheduled", "confirmed", "arrived", "done", "cancelled", "no_show"]) }),
      handler: async (ctx, input) => {
        const appt = ctx.db.get<{ id: string }>("SELECT id FROM appointments WHERE id = ? AND deleted_at IS NULL", [input.id]);
        if (!appt) throw new AppError("NOT_FOUND");
        ctx.db.run("UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?", [input.status, ctx.nowIso(), input.id]);
        await ctx.audit(`care.appointment.${input.status}`, "appointments", input.id);
        await ctx.core.recordChange("appointments", input.id, "update", { status: input.status });
        return true;
      },
    }),

    "care.patient.file": method({
      module: "care",
      permission: "care.read",
      input: z.object({ id: ID }),
      handler: async (ctx, input) => {
        const p = ctx.db.get<Record<string, any>>(
          `SELECT id, file_number AS fileNumber, last_name AS lastName, first_name AS firstName, gender, birth_date AS birthDate, phone, email,
             city, address, insurer, insurance_number AS insuranceNumber, blood_group AS bloodGroup, allergies, history,
             current_treatment AS currentTreatment, notes
           FROM patients WHERE id = ? AND deleted_at IS NULL`,
          [input.id],
        );
        if (!p) throw new AppError("NOT_FOUND");
        const medical = ctx.can("care.medical");
        if (!medical) for (const k of ["bloodGroup", "allergies", "history", "currentTreatment"]) delete p[k];
        const out: Record<string, unknown> = { patient: p, medical };
        out.visits = ctx.db.all(
          `SELECT v.id, v.date, v.reason, v.fee, v.paid, ${medical ? "v.diagnosis, v.treatment, v.weight, v.temperature, v.blood_pressure AS bloodPressure," : ""}
             pr.name AS practitionerName FROM visits v LEFT JOIN practitioners pr ON pr.id = v.practitioner_id
           WHERE v.patient_id = ? AND v.deleted_at IS NULL ORDER BY v.date DESC LIMIT 100`,
          [p.id],
        );
        out.appointments = ctx.db.all(
          `SELECT a.id, a.date, a.time, a.status, a.reason, pr.name AS practitionerName FROM appointments a LEFT JOIN practitioners pr ON pr.id = a.practitioner_id
           WHERE a.patient_id = ? AND a.deleted_at IS NULL ORDER BY a.date DESC, a.time DESC LIMIT 50`,
          [p.id],
        );
        if (ctx.isActive("clinic") && ctx.can("clinic.read")) {
          out.prescriptions = ctx.db.all("SELECT id, date, items FROM prescriptions WHERE patient_id = ? AND deleted_at IS NULL ORDER BY date DESC LIMIT 50", [p.id]);
          out.certificates = ctx.db.all("SELECT id, date, kind, rest_days AS restDays FROM certificates WHERE patient_id = ? AND deleted_at IS NULL ORDER BY date DESC LIMIT 50", [p.id]);
        }
        if (ctx.isActive("dental") && ctx.can("dental.read")) {
          out.dental = ctx.db.all(
            `SELECT d.id, d.date, d.tooth, d.status, d.fee, d.paid, a.name AS act FROM dental_treatments d JOIN dental_acts a ON a.id = d.act_id
             WHERE d.patient_id = ? AND d.deleted_at IS NULL ORDER BY d.date DESC`,
            [p.id],
          );
        }
        if (ctx.isActive("lab") && ctx.can("lab.read")) {
          out.lab = ctx.db.all("SELECT id, reference, date, status, total, paid FROM lab_requests WHERE patient_id = ? AND deleted_at IS NULL ORDER BY date DESC", [p.id]);
        }
        if (ctx.isActive("physio") && ctx.can("physio.read")) {
          out.physio = ctx.db.all(
            `SELECT pl.id, pl.diagnosis, pl.start_date AS startDate, pl.status, pl.sessions_prescribed AS sessionsPrescribed,
               (SELECT count(*) FROM physio_sessions s WHERE s.plan_id = pl.id AND s.deleted_at IS NULL) AS sessionsDone
             FROM physio_plans pl WHERE pl.patient_id = ? AND pl.deleted_at IS NULL ORDER BY pl.start_date DESC`,
            [p.id],
          );
        }
        const balance = ctx.db.get<{ due: number }>(
          `SELECT coalesce((SELECT sum(fee - paid) FROM visits WHERE patient_id = ?1 AND deleted_at IS NULL),0)
             + coalesce((SELECT sum(fee - paid) FROM dental_treatments WHERE patient_id = ?1 AND deleted_at IS NULL AND status <> 'planned'),0)
             + coalesce((SELECT sum(total - paid) FROM lab_requests WHERE patient_id = ?1 AND deleted_at IS NULL),0)
             + coalesce((SELECT sum(s.fee - s.paid) FROM physio_sessions s JOIN physio_plans pl ON pl.id = s.plan_id WHERE pl.patient_id = ?1 AND s.deleted_at IS NULL),0) AS due`,
          [p.id],
        );
        out.balance = balance?.due ?? 0;
        return out;
      },
    }),

    "health.summary": method({
      permission: "dashboard.read",
      input: z.object({}).default({}),
      handler: async (ctx) => {
        const today = todayIso();
        const monthStart = `${today.slice(0, 7)}-01`;
        const out: Record<string, unknown> = {};
        if (ctx.isActive("care") && ctx.can("care.read")) {
          out.care = ctx.db.get(
            `SELECT (SELECT count(*) FROM appointments WHERE deleted_at IS NULL AND date = ?1 AND status NOT IN ('cancelled','no_show')) AS todayAppointments,
               (SELECT count(*) FROM appointments WHERE deleted_at IS NULL AND date = ?1 AND status = 'arrived') AS waiting,
               (SELECT count(*) FROM patients WHERE deleted_at IS NULL) AS patients,
               (SELECT count(*) FROM patients WHERE deleted_at IS NULL AND created_at >= ?2) AS newPatients,
               (SELECT count(*) FROM visits WHERE deleted_at IS NULL AND date >= ?2) AS monthVisits`,
            [today, monthStart],
          );
          out.today = ctx.db.all(
            `SELECT a.id, a.time, a.status, a.reason, (p.last_name || ' ' || p.first_name) AS patientName, pr.name AS practitionerName
             FROM appointments a JOIN patients p ON p.id = a.patient_id LEFT JOIN practitioners pr ON pr.id = a.practitioner_id
             WHERE a.deleted_at IS NULL AND a.date = ? AND a.status NOT IN ('cancelled','no_show') ORDER BY a.time LIMIT 12`,
            [today],
          );
          if (ctx.can("care.billing")) {
            out.income = ctx.db.get(
              `SELECT coalesce((SELECT sum(paid) FROM visits WHERE deleted_at IS NULL AND date >= ?1),0)
                 + coalesce((SELECT sum(paid) FROM dental_treatments WHERE deleted_at IS NULL AND date >= ?1),0)
                 + coalesce((SELECT sum(paid) FROM lab_requests WHERE deleted_at IS NULL AND date >= ?1),0)
                 + coalesce((SELECT sum(paid) FROM physio_sessions WHERE deleted_at IS NULL AND date >= ?1),0) AS month,
                 coalesce((SELECT sum(fee - paid) FROM visits WHERE deleted_at IS NULL),0)
                 + coalesce((SELECT sum(fee - paid) FROM dental_treatments WHERE deleted_at IS NULL AND status <> 'planned'),0)
                 + coalesce((SELECT sum(total - paid) FROM lab_requests WHERE deleted_at IS NULL),0)
                 + coalesce((SELECT sum(fee - paid) FROM physio_sessions WHERE deleted_at IS NULL),0) AS unpaid`,
              [monthStart],
            );
          }
        }
        if (ctx.isActive("dental") && ctx.can("dental.read")) {
          out.dental = ctx.db.get(
            `SELECT (SELECT count(*) FROM dental_treatments WHERE deleted_at IS NULL AND status = 'planned') AS planned,
               (SELECT count(*) FROM dental_treatments WHERE deleted_at IS NULL AND status = 'in_progress') AS inProgress`,
          );
        }
        if (ctx.isActive("lab") && ctx.can("lab.read")) {
          out.lab = ctx.db.get(
            `SELECT (SELECT count(*) FROM lab_requests WHERE deleted_at IS NULL AND status IN ('received','in_progress')) AS pending,
               (SELECT count(*) FROM lab_requests WHERE deleted_at IS NULL AND status = 'in_progress') AS toValidate,
               (SELECT count(*) FROM lab_requests WHERE deleted_at IS NULL AND urgent = 1 AND status IN ('received','in_progress')) AS urgent,
               (SELECT count(*) FROM lab_requests WHERE deleted_at IS NULL AND date >= ?) AS month`,
            [monthStart],
          );
        }
        if (ctx.isActive("physio") && ctx.can("physio.read")) {
          out.physio = ctx.db.get(
            `SELECT (SELECT count(*) FROM physio_plans WHERE deleted_at IS NULL AND status = 'active') AS activePlans,
               (SELECT count(*) FROM physio_sessions WHERE deleted_at IS NULL AND date = ?) AS todaySessions,
               (SELECT count(*) FROM physio_sessions WHERE deleted_at IS NULL AND date >= ?) AS monthSessions`,
            [today, monthStart],
          );
        }
        if (ctx.isActive("pharmacy") && ctx.can("pharmacy.read")) {
          out.pharmacy = ctx.db.get(
            `SELECT (SELECT count(*) FROM medicine_lots WHERE deleted_at IS NULL AND quantity > 0 AND expiry_date < ?1) AS expired,
               (SELECT count(*) FROM medicine_lots WHERE deleted_at IS NULL AND quantity > 0 AND expiry_date >= ?1 AND expiry_date <= date(?1, '+90 day')) AS expiringSoon,
               (SELECT count(*) FROM pharmacy_prescriptions WHERE deleted_at IS NULL AND status <> 'served') AS pendingPrescriptions,
               (SELECT coalesce(sum(insured_part),0) FROM pharmacy_prescriptions WHERE deleted_at IS NULL AND date >= ?2) AS monthInsured`,
            [today, monthStart],
          );
        }
        if (ctx.isActive("vet") && ctx.can("vet.read")) {
          out.vet = ctx.db.get(
            `SELECT (SELECT count(*) FROM animals WHERE deleted_at IS NULL) AS animals,
               (SELECT count(*) FROM vet_visits WHERE deleted_at IS NULL AND date = ?1) AS todayVisits,
               (SELECT count(*) FROM vet_visits WHERE deleted_at IS NULL AND date >= ?2) AS monthVisits,
               (SELECT coalesce(sum(paid),0) FROM vet_visits WHERE deleted_at IS NULL AND date >= ?2) AS monthIncome,
               (SELECT count(*) FROM vaccinations v WHERE v.deleted_at IS NULL AND v.next_due IS NOT NULL AND v.next_due <= date(?1, '+7 day')
                  AND NOT EXISTS (SELECT 1 FROM vaccinations w WHERE w.animal_id = v.animal_id AND w.vaccine = v.vaccine AND w.date > v.date AND w.deleted_at IS NULL)) AS vaccinesDue`,
            [today, monthStart],
          );
        }
        return out;
      },
    }),

    /* ------------------------------- Dental ------------------------------- */
    "dental.chart": method({
      module: "dental",
      permission: "dental.read",
      input: z.object({ patientId: ID }),
      handler: async (ctx, input) =>
        ctx.db.all(
          `SELECT d.id, d.date, d.tooth, d.status, d.surface, d.fee, d.paid, d.notes, a.name AS act
           FROM dental_treatments d JOIN dental_acts a ON a.id = d.act_id
           WHERE d.patient_id = ? AND d.deleted_at IS NULL ORDER BY d.date DESC`,
          [input.patientId],
        ),
    }),

    /* -------------------------------- Lab --------------------------------- */
    "lab.request.detail": method({
      module: "lab",
      permission: "lab.read",
      input: z.object({ id: ID }),
      handler: async (ctx, input) => labRequestDetail(ctx, input.id),
    }),

    "lab.request.addTests": method({
      module: "lab",
      permission: "lab.write",
      mutates: true,
      input: z.object({ id: ID, testIds: z.array(ID).min(1).max(100) }),
      handler: async (ctx, input) => {
        const req = labRequestOrFail(ctx, input.id);
        if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
        let added = 0;
        for (const testId of new Set(input.testIds)) {
          const test = ctx.db.get("SELECT 1 AS ok FROM lab_tests WHERE id = ? AND deleted_at IS NULL", [testId]);
          if (!test) throw new AppError("VALIDATION", "error.validation", { fields: { testIds: "error.refMissing" } });
          const exists = ctx.db.get("SELECT 1 AS ok FROM lab_results WHERE request_id = ? AND test_id = ? AND deleted_at IS NULL", [req.id, testId]);
          if (exists) continue;
          ctx.db.run("INSERT INTO lab_results (id, request_id, test_id, created_by) VALUES (?, ?, ?, ?)", [newId(), req.id, testId, ctx.userId]);
          added++;
        }
        recomputeLabTotal(ctx, req.id);
        await ctx.audit("lab.request.addTests", "lab_requests", req.id, { added });
        return { added };
      },
    }),

    "lab.result.remove": method({
      module: "lab",
      permission: "lab.write",
      mutates: true,
      input: z.object({ id: ID }),
      handler: async (ctx, input) => {
        const res = ctx.db.get<{ request_id: string }>("SELECT request_id FROM lab_results WHERE id = ? AND deleted_at IS NULL", [input.id]);
        if (!res) throw new AppError("NOT_FOUND");
        const req = labRequestOrFail(ctx, res.request_id);
        if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
        ctx.db.run("UPDATE lab_results SET deleted_at = ? WHERE id = ?", [ctx.nowIso(), input.id]);
        recomputeLabTotal(ctx, req.id);
        await ctx.audit("lab.result.remove", "lab_requests", req.id);
        return true;
      },
    }),

    "lab.results.save": method({
      module: "lab",
      permission: "lab.write",
      mutates: true,
      input: z.object({
        id: ID,
        results: z.array(z.object({ id: ID, value: z.string().trim().max(120), comment: z.string().trim().max(300).default("") })).max(200),
      }),
      handler: async (ctx, input) => {
        const req = labRequestOrFail(ctx, input.id);
        if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
        for (const r of input.results) {
          const row = ctx.db.get<{ ref_low: number | null; ref_high: number | null }>(
            `SELECT t.ref_low, t.ref_high FROM lab_results r JOIN lab_tests t ON t.id = r.test_id WHERE r.id = ? AND r.request_id = ? AND r.deleted_at IS NULL`,
            [r.id, req.id],
          );
          if (!row) throw new AppError("NOT_FOUND");
          ctx.db.run("UPDATE lab_results SET value = ?, comment = ?, flag = ?, updated_at = ? WHERE id = ?", [
            r.value || null,
            r.comment || null,
            labFlag(r.value, row.ref_low, row.ref_high),
            ctx.nowIso(),
            r.id,
          ]);
        }
        const anyValue = ctx.db.get("SELECT 1 AS ok FROM lab_results WHERE request_id = ? AND deleted_at IS NULL AND value IS NOT NULL", [req.id]);
        if (anyValue && req.status === "received") ctx.db.run("UPDATE lab_requests SET status = 'in_progress', updated_at = ? WHERE id = ?", [ctx.nowIso(), req.id]);
        await ctx.audit("lab.results.save", "lab_requests", req.id, { count: input.results.length });
        return true;
      },
    }),

    "lab.request.validate": method({
      module: "lab",
      permission: "lab.validate",
      mutates: true,
      input: z.object({ id: ID }),
      handler: async (ctx, input) => {
        const req = labRequestOrFail(ctx, input.id);
        if (req.status === "validated" || req.status === "delivered") throw businessError("lab.err.locked");
        const counts = ctx.db.get<{ n: number; missing: number }>(
          "SELECT count(*) AS n, sum(CASE WHEN value IS NULL OR value = '' THEN 1 ELSE 0 END) AS missing FROM lab_results WHERE request_id = ? AND deleted_at IS NULL",
          [req.id],
        );
        if (!counts?.n) throw businessError("lab.err.noTests");
        if (counts.missing) throw businessError("lab.err.missingValues", { count: counts.missing });
        ctx.db.run("UPDATE lab_requests SET status = 'validated', validated_by = ?, validated_at = ?, updated_at = ? WHERE id = ?", [
          ctx.userId,
          ctx.nowIso(),
          ctx.nowIso(),
          req.id,
        ]);
        await ctx.audit("lab.request.validate", "lab_requests", req.id);
        return true;
      },
    }),

    "lab.request.deliver": method({
      module: "lab",
      permission: "lab.write",
      mutates: true,
      input: z.object({ id: ID }),
      handler: async (ctx, input) => {
        const req = labRequestOrFail(ctx, input.id);
        if (req.status !== "validated") throw businessError("lab.err.notValidated");
        ctx.db.run("UPDATE lab_requests SET status = 'delivered', updated_at = ? WHERE id = ?", [ctx.nowIso(), req.id]);
        await ctx.audit("lab.request.deliver", "lab_requests", req.id);
        return true;
      },
    }),

    /* ------------------------------ Pharmacy ------------------------------ */
    "pharmacy.expiry": method({
      module: "pharmacy",
      permission: "pharmacy.read",
      input: z.object({ days: z.number().int().min(0).max(730).default(90) }),
      handler: async (ctx, input) =>
        ctx.db.all(
          `SELECT l.id, l.lot_number AS lotNumber, l.expiry_date AS expiryDate, l.quantity, p.name AS productName, p.sku,
             s.name AS supplierName, CAST(julianday(l.expiry_date) - julianday(date('now')) AS INTEGER) AS daysLeft
           FROM medicine_lots l JOIN products p ON p.id = l.product_id LEFT JOIN suppliers s ON s.id = l.supplier_id
           WHERE l.deleted_at IS NULL AND l.quantity > 0 AND l.expiry_date <= date('now', '+' || ? || ' day')
           ORDER BY l.expiry_date`,
          [input.days],
        ),
    }),

    /* -------------------------------- Vet --------------------------------- */
    "vet.vaccines.due": method({
      module: "vet",
      permission: "vet.read",
      input: z.object({ days: z.number().int().min(0).max(365).default(30) }),
      handler: async (ctx, input) =>
        ctx.db.all(
          `SELECT v.id, v.vaccine, v.date, v.next_due AS nextDue, a.id AS animalId, a.name AS animalName, a.species, a.owner_name AS ownerName,
             a.owner_phone AS ownerPhone, CAST(julianday(v.next_due) - julianday(date('now')) AS INTEGER) AS daysLeft
           FROM vaccinations v JOIN animals a ON a.id = v.animal_id
           WHERE v.deleted_at IS NULL AND a.deleted_at IS NULL AND v.next_due IS NOT NULL AND v.next_due <= date('now', '+' || ? || ' day')
             AND NOT EXISTS (SELECT 1 FROM vaccinations w WHERE w.animal_id = v.animal_id AND w.vaccine = v.vaccine AND w.date > v.date AND w.deleted_at IS NULL)
           ORDER BY v.next_due`,
          [input.days],
        ),
    }),

    "vet.animal.history": method({
      module: "vet",
      permission: "vet.read",
      input: z.object({ id: ID }),
      handler: async (ctx, input) => {
        const animal = ctx.db.get("SELECT * FROM animals WHERE id = ? AND deleted_at IS NULL", [input.id]);
        if (!animal) throw new AppError("NOT_FOUND");
        return {
          animal,
          visits: ctx.db.all("SELECT id, date, reason, diagnosis, treatment, fee, paid FROM vet_visits WHERE animal_id = ? AND deleted_at IS NULL ORDER BY date DESC", [input.id]),
          vaccinations: ctx.db.all("SELECT id, vaccine, date, batch, next_due AS nextDue FROM vaccinations WHERE animal_id = ? AND deleted_at IS NULL ORDER BY date DESC", [input.id]),
        };
      },
    }),
  };
}
