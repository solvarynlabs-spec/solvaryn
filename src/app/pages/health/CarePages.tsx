import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarCheck,
  CalendarX,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileDown,
  Pencil,
  Phone,
  Plus,
  Printer,
  Smile,
  UserCheck,
  UserX,
} from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { optionLabel } from "@/shared/data/resource-utils";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useRpc } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Input, Select } from "@/shared/ui/input";
import { Badge, Stat, StatRow, Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { EmptyState, ErrorState } from "@/shared/ui/empty-state";
import { Skeleton } from "@/shared/ui/skeleton";
import { ResourcePage, type Row } from "@/shared/data/ResourcePage";
import { ResourceForm, useRefOptions } from "@/shared/data/ResourceForm";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing iso. */
function weekStart(iso: string): string {
  const d = new Date(`${iso}T12:00:00`);
  const day = (d.getDay() + 6) % 7;
  return addDays(iso, -day);
}

const STATUS_TONE: Record<string, "neutral" | "ok" | "warn" | "danger" | "accent"> = {
  scheduled: "neutral",
  confirmed: "accent",
  arrived: "warn",
  done: "ok",
  cancelled: "danger",
  no_show: "danger",
};

export function DocButtons({ method, payload }: { method: string; payload: Record<string, unknown> }) {
  const t = useAppStore((s) => s.t);
  return (
    <>
      <Button size="sm" variant="ghost" title={t("export.print")} onClick={() => void act(() => rpc(method, { ...payload, action: "print" }))}>
        <Printer size={14} />
      </Button>
      <Button size="sm" variant="ghost" title="PDF" onClick={() => void act(() => rpc(method, { ...payload, action: "pdf" }))}>
        <FileDown size={14} />
      </Button>
    </>
  );
}

/** Patient picker shared by the dental chart and other per-patient screens. */
export function PatientPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const t = useAppStore((s) => s.t);
  const options = useRefOptions("visits");
  const patients = options.patientId ?? [];
  return (
    <Select className="w-auto min-w-[240px]" value={value} onChange={(e) => onChange(e.target.value)} aria-label={t("field.patientId")}>
      <option value="">{t("care.choosePatient")}</option>
      {patients.map((p) => (
        <option key={p.id} value={p.id}>
          {p.label}
        </option>
      ))}
    </Select>
  );
}

/* ------------------------------------------------------------------ */
/* Agenda                                                              */
/* ------------------------------------------------------------------ */

export function AgendaPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const date = useAppStore((s) => s.date);
  const [day, setDay] = useState(todayIso());
  const [view, setView] = useState<"day" | "week">("day");
  const [practitionerId, setPractitionerId] = useState("");
  const [form, setForm] = useState<{ id: string | null; defaults?: Record<string, unknown> } | null>(null);
  const options = useRefOptions("appointments");
  const range = view === "day" ? { from: day, to: day } : { from: weekStart(day), to: addDays(weekStart(day), 6) };
  const { data, error, loading, reload } = useRpc<Row[]>("care.agenda", { ...range, ...(practitionerId ? { practitionerId } : {}) });

  const setStatus = async (id: string, status: string) => {
    if (await act(() => rpc("care.appointment.status", { id, status }), t(`care.statusSet.${status}`))) void reload();
  };

  const counts = useMemo(() => {
    const rows = (data ?? []).filter((r) => r.date === day);
    return {
      total: rows.filter((r) => r.status !== "cancelled" && r.status !== "no_show").length,
      waiting: rows.filter((r) => r.status === "arrived").length,
      done: rows.filter((r) => r.status === "done").length,
    };
  }, [data, day]);

  return (
    <div className="sv-fade space-y-4">
      <PageHeader
        kicker={t("nav.group.care")}
        title={t("care.agenda")}
        description={view === "day" ? date(day) : `${date(range.from)} — ${date(range.to)}`}
        actions={
          can("care.write") ? (
            <Button variant="primary" onClick={() => setForm({ id: null, defaults: { date: day, time: "09:00", ...(practitionerId ? { practitionerId } : {}) } })}>
              <Plus size={15} /> {t("res.appointments.new")}
            </Button>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button size="sm" variant="secondary" onClick={() => setDay(addDays(day, view === "day" ? -1 : -7))} aria-label={t("common.previous")}>
            <ChevronLeft size={15} className="sv-flip" />
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setDay(todayIso())}>
            {t("care.today")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setDay(addDays(day, view === "day" ? 1 : 7))} aria-label={t("common.next")}>
            <ChevronRight size={15} className="sv-flip" />
          </Button>
        </div>
        <Input type="date" className="w-auto" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t("field.date")} />
        <Select className="w-auto" value={practitionerId} onChange={(e) => setPractitionerId(e.target.value)} aria-label={t("field.practitionerId")}>
          <option value="">{t("care.allPractitioners")}</option>
          {(options.practitionerId ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </Select>
        <div className="ms-auto">
          <Tabs
            tabs={[
              { id: "day", label: t("care.dayView") },
              { id: "week", label: t("care.weekView") },
            ]}
            value={view}
            onChange={setView}
          />
        </div>
      </div>

      {view === "day" ? (
        <StatRow>
          <Stat icon={<CalendarCheck size={16} />} label={t("care.appointmentsOfDay")} value={counts.total} />
          <Stat icon={<Clock size={16} />} label={t("care.waitingRoom")} value={counts.waiting} tone={counts.waiting ? "warn" : undefined} />
          <Stat icon={<UserCheck size={16} />} label={t("care.seen")} value={counts.done} tone="ok" />
        </StatRow>
      ) : null}

      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : null}
      {loading && !data ? <Skeleton className="h-64 w-full" /> : null}

      {data && view === "day" ? (
        data.length ? (
          <section className="sv-panel divide-y divide-line">
            {data.map((a) => (
              <div key={a.id} className={cn("flex flex-wrap items-center gap-4 px-5 py-3", (a.status === "cancelled" || a.status === "no_show") && "opacity-55")}>
                <div className="w-16 shrink-0">
                  <div className="sv-num text-[17px] font-semibold">{a.time}</div>
                  <div className="text-[11px] text-faint">{t("care.minutes", { n: a.duration })}</div>
                </div>
                <div className="min-w-[180px] flex-1">
                  <Link to={`/care/patients/${a.patientId}`} className="font-medium hover:underline">
                    {a.patientName}
                  </Link>
                  <div className="flex flex-wrap gap-x-3 text-[12px] text-muted">
                    {a.reason ? <span>{a.reason}</span> : null}
                    {a.patientPhone ? (
                      <span className="inline-flex items-center gap-1">
                        <Phone size={11} /> {a.patientPhone}
                      </span>
                    ) : null}
                    {a.practitionerName ? <span>{a.practitionerName}</span> : null}
                  </div>
                </div>
                <Badge tone={STATUS_TONE[a.status] ?? "neutral"}>{optionLabel("status", a.status)}</Badge>
                {can("care.write") ? (
                  <div className="flex items-center gap-1">
                    {a.status === "scheduled" || a.status === "confirmed" ? (
                      <Button size="sm" variant="secondary" onClick={() => void setStatus(a.id, "arrived")}>
                        <UserCheck size={14} /> {t("care.markArrived")}
                      </Button>
                    ) : null}
                    {a.status === "arrived" ? (
                      <Button size="sm" variant="primary" onClick={() => void setStatus(a.id, "done")}>
                        <CalendarCheck size={14} /> {t("care.markDone")}
                      </Button>
                    ) : null}
                    {a.status !== "done" && a.status !== "cancelled" && a.status !== "no_show" ? (
                      <>
                        <Button size="sm" variant="ghost" title={t("care.markNoShow")} onClick={() => void setStatus(a.id, "no_show")}>
                          <UserX size={14} />
                        </Button>
                        <Button size="sm" variant="ghost" className="text-danger" title={t("care.markCancelled")} onClick={() => void setStatus(a.id, "cancelled")}>
                          <CalendarX size={14} />
                        </Button>
                      </>
                    ) : null}
                    <Button size="sm" variant="ghost" title={t("common.edit")} onClick={() => setForm({ id: a.id })}>
                      <Pencil size={14} />
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : (
          <EmptyState icon={<CalendarCheck size={28} />} title={t("care.noAppointments")} body={t("care.noAppointmentsBody")} />
        )
      ) : null}

      {data && view === "week" ? (
        <section className="grid gap-2 md:grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => addDays(range.from, i)).map((iso) => {
            const list = data.filter((a) => a.date === iso);
            return (
              <div key={iso} className={cn("sv-panel min-h-40 p-2", iso === todayIso() && "ring-2 ring-accent/40")}>
                <button className="mb-2 w-full text-start text-[12px] font-semibold text-muted hover:text-accent" onClick={() => (setDay(iso), setView("day"))}>
                  {t(`day.${new Date(`${iso}T12:00:00`).getDay()}`)} {date(iso).slice(0, 5)}
                </button>
                <div className="space-y-1">
                  {list.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => setForm({ id: a.id })}
                      className={cn(
                        "block w-full truncate rounded-[6px] px-1.5 py-1 text-start text-[11.5px]",
                        a.status === "done" ? "bg-ok/12 text-ok" : a.status === "cancelled" || a.status === "no_show" ? "bg-danger/10 text-danger line-through" : "bg-accent/12 text-ink",
                      )}
                      title={`${a.time} ${a.patientName}${a.reason ? ` — ${a.reason}` : ""}`}
                    >
                      <span className="sv-num font-semibold">{a.time}</span> {a.patientName}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </section>
      ) : null}

      <ResourceForm
        resource="appointments"
        id={form?.id ?? null}
        open={Boolean(form)}
        defaults={form?.defaults}
        onClose={() => setForm(null)}
        onSaved={() => {
          setForm(null);
          void reload();
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Patients                                                            */
/* ------------------------------------------------------------------ */

export function PatientsPage() {
  const t = useAppStore((s) => s.t);
  const navigate = useNavigate();
  return <ResourcePage resource="patients" kicker={t("nav.group.care")} onRowClick={(r) => navigate(`/care/patients/${r.id}`)} />;
}

export function PractitionersPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="practitioners" kicker={t("nav.group.care")} />;
}

export function VisitsPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="visits"
      kicker={t("nav.group.care")}
      rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "visits", id: row.id }} />}
    />
  );
}

export function PrescriptionsPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="prescriptions"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso() }}
      rowActions={(row) => <DocButtons method="doc.prescription" payload={{ id: row.id }} />}
    />
  );
}

export function CertificatesPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="certificates"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso(), startDate: todayIso() }}
      rowActions={(row) => <DocButtons method="doc.certificate" payload={{ id: row.id }} />}
    />
  );
}

interface PatientFile {
  patient: Row;
  medical: boolean;
  balance: number;
  visits: Row[];
  appointments: Row[];
  prescriptions?: Row[];
  certificates?: Row[];
  dental?: Row[];
  lab?: Row[];
  physio?: Row[];
}

type FileTab = "visits" | "appointments" | "prescriptions" | "certificates" | "dental" | "lab" | "physio";

export function PatientFilePage() {
  const { id = "" } = useParams();
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const date = useAppStore((s) => s.date);
  const isActive = useAppStore((s) => s.isActive);
  const can = useAppStore((s) => s.can);
  const [tab, setTab] = useState<FileTab>("visits");
  const [edit, setEdit] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const { data, error } = useRpc<PatientFile>("care.patient.file", { id }, [reloadKey]);

  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!data) return <Skeleton className="h-72 w-full" />;
  const p = data.patient;
  const age = p.birthDate ? Math.floor((Date.now() - new Date(p.birthDate).getTime()) / (365.25 * 86400000)) : null;
  const tabs: { id: FileTab; label: string }[] = [
    { id: "visits", label: t("res.visits.title") },
    { id: "appointments", label: t("res.appointments.title") },
    ...(isActive("clinic") && can("clinic.read")
      ? [
          { id: "prescriptions" as const, label: t("res.prescriptions.title") },
          { id: "certificates" as const, label: t("res.certificates.title") },
        ]
      : []),
    ...(isActive("dental") && can("dental.read") ? [{ id: "dental" as const, label: t("res.dental_treatments.title") }] : []),
    ...(isActive("lab") && can("lab.read") ? [{ id: "lab" as const, label: t("res.lab_requests.title") }] : []),
    ...(isActive("physio") && can("physio.read") ? [{ id: "physio" as const, label: t("res.physio_plans.title") }] : []),
  ];
  const fixed = { patientId: id };
  const hidden = ["patientId"];
  const bump = () => setReloadKey((k) => k + 1);

  let content: ReactNode = null;
  if (tab === "visits")
    content = (
      <ResourcePage
        resource="visits"
        title={t("res.visits.title")}
        fixedFilters={fixed}
        defaults={{ ...fixed, date: todayIso() }}
        hiddenFields={hidden}
        onChanged={bump}
        rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "visits", id: row.id }} />}
      />
    );
  if (tab === "appointments")
    content = <ResourcePage resource="appointments" title={t("res.appointments.title")} fixedFilters={fixed} defaults={{ ...fixed, date: todayIso(), time: "09:00" }} hiddenFields={hidden} />;
  if (tab === "prescriptions")
    content = (
      <ResourcePage
        resource="prescriptions"
        title={t("res.prescriptions.title")}
        fixedFilters={fixed}
        defaults={{ ...fixed, date: todayIso() }}
        hiddenFields={hidden}
        rowActions={(row) => <DocButtons method="doc.prescription" payload={{ id: row.id }} />}
      />
    );
  if (tab === "certificates")
    content = (
      <ResourcePage
        resource="certificates"
        title={t("res.certificates.title")}
        fixedFilters={fixed}
        defaults={{ ...fixed, date: todayIso(), startDate: todayIso() }}
        hiddenFields={hidden}
        rowActions={(row) => <DocButtons method="doc.certificate" payload={{ id: row.id }} />}
      />
    );
  if (tab === "dental")
    content = (
      <ResourcePage
        resource="dental_treatments"
        title={t("res.dental_treatments.title")}
        fixedFilters={fixed}
        defaults={{ ...fixed, date: todayIso() }}
        hiddenFields={hidden}
        onChanged={bump}
        rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "dental_treatments", id: row.id }} />}
      />
    );
  if (tab === "lab")
    content = <ResourcePage resource="lab_requests" title={t("res.lab_requests.title")} fixedFilters={fixed} defaults={{ ...fixed, date: todayIso() }} hiddenFields={hidden} onChanged={bump} />;
  if (tab === "physio") content = <ResourcePage resource="physio_plans" title={t("res.physio_plans.title")} fixedFilters={fixed} defaults={{ ...fixed, startDate: todayIso() }} hiddenFields={hidden} />;

  return (
    <div className="sv-fade space-y-4">
      <Link to="/care/patients" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-accent">
        <ArrowLeft size={14} className="sv-flip" /> {t("res.patients.title")}
      </Link>
      <section className="sv-panel overflow-hidden">
        <div className="flex flex-wrap items-start gap-5 p-5">
          <div className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-accent text-[20px] font-semibold text-accent-ink">
            {(p.lastName?.[0] ?? "").toUpperCase()}
            {(p.firstName?.[0] ?? "").toUpperCase()}
          </div>
          <div className="min-w-[220px] flex-1">
            <div className="text-[12px] text-faint">{p.fileNumber}</div>
            <h1 className="text-[22px]">
              {p.lastName} {p.firstName}
            </h1>
            <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted">
              <span>{t(`opt.gender.${p.gender}`)}</span>
              {age !== null ? (
                <span>
                  {t("care.ageYears", { n: age })} · {date(p.birthDate)}
                </span>
              ) : null}
              {p.phone ? (
                <span className="inline-flex items-center gap-1">
                  <Phone size={12} /> {p.phone}
                </span>
              ) : null}
              {p.insurer && p.insurer !== "none" ? (
                <span>
                  {t(`opt.insurer.${p.insurer}`)}
                  {p.insuranceNumber ? ` · ${p.insuranceNumber}` : ""}
                </span>
              ) : null}
              {data.medical && p.bloodGroup ? <Badge tone="danger">{t(`opt.bloodGroup.${p.bloodGroup}`)}</Badge> : null}
            </div>
          </div>
          <div className="text-end">
            <div className="text-[12px] text-faint">{t("care.balance")}</div>
            <div className={cn("sv-num text-[20px] font-semibold", data.balance > 0 && "text-danger")}>{money(data.balance)}</div>
            {can("care.write") ? (
              <Button size="sm" variant="secondary" className="mt-2" onClick={() => setEdit(true)}>
                <Pencil size={13} /> {t("common.edit")}
              </Button>
            ) : null}
          </div>
        </div>
        {data.medical && (p.allergies || p.history || p.currentTreatment) ? (
          <div className="grid gap-px border-t border-line bg-line md:grid-cols-3">
            <MedicalNote title={t("field.allergies")} text={p.allergies} alert />
            <MedicalNote title={t("field.history")} text={p.history} />
            <MedicalNote title={t("field.currentTreatment")} text={p.currentTreatment} />
          </div>
        ) : null}
      </section>
      <div className="flex flex-wrap items-center gap-3">
        <Tabs tabs={tabs} value={tab} onChange={setTab} />
        {isActive("dental") && can("dental.read") ? (
          <Link to={`/dental/chart?patient=${id}`} className="ms-auto inline-flex items-center gap-1.5 text-[13px] text-accent hover:underline">
            <Smile size={14} /> {t("dental.chart")}
          </Link>
        ) : null}
      </div>
      <div key={tab}>{content}</div>
      <ResourceForm
        resource="patients"
        id={edit ? id : null}
        open={edit}
        onClose={() => setEdit(false)}
        onSaved={() => {
          setEdit(false);
          bump();
        }}
      />
    </div>
  );
}

function MedicalNote({ title, text, alert }: { title: string; text?: string | null; alert?: boolean }) {
  return (
    <div className="bg-surface px-5 py-3">
      <div className={cn("mb-1 flex items-center gap-1.5 text-[11px] font-semibold tracking-wide uppercase", alert && text ? "text-danger" : "text-faint")}>
        {alert && text ? <AlertTriangle size={12} /> : null}
        {title}
      </div>
      <div className="whitespace-pre-wrap text-[13px]">{text || "—"}</div>
    </div>
  );
}
