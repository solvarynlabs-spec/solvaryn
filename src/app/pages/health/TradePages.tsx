import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, FlaskConical, PackageCheck, Phone, Plus, Save, Send, Trash2, X } from "lucide-react";
import { todayIso } from "@shared/calc";
import { LAB_SECTIONS } from "@shared/resources-health";
import { useAppStore } from "@/core/app-store";
import { fromFormValues, optionLabel, toFormValues } from "@/shared/data/resource-utils";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useRpc } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Input, Select } from "@/shared/ui/input";
import { Badge, Stat, StatRow, Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { Dialog } from "@/shared/ui/dialog";
import { EmptyState, ErrorState } from "@/shared/ui/empty-state";
import { Skeleton } from "@/shared/ui/skeleton";
import { DataTable } from "@/shared/data/DataTable";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";
import { ResourcePage, type Row } from "@/shared/data/ResourcePage";
import { DocButtons, PatientPicker } from "./CarePages";

/* ------------------------------------------------------------------ */
/* Dental                                                              */
/* ------------------------------------------------------------------ */

const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

const TOOTH_STYLE: Record<string, string> = {
  planned: "fill-[color-mix(in_srgb,var(--sv-warn)_30%,white)] stroke-warn",
  in_progress: "fill-[color-mix(in_srgb,var(--sv-accent)_30%,white)] stroke-accent",
  done: "fill-[color-mix(in_srgb,var(--sv-ok)_28%,white)] stroke-ok",
};

function Tooth({ n, status, selected, onClick }: { n: number; status?: string; selected: boolean; onClick: () => void }) {
  const molar = n % 10 >= 6;
  const premolar = n % 10 === 4 || n % 10 === 5;
  const w = molar ? 34 : premolar ? 28 : 24;
  return (
    <button type="button" onClick={onClick} className="group flex flex-col items-center gap-1" title={String(n)}>
      <svg width={w} height="40" viewBox={`0 0 ${w} 40`} className={cn("transition-transform group-hover:-translate-y-0.5", selected && "drop-shadow-[0_0_4px_var(--sv-accent)]")}>
        <path
          d={`M3 8 Q3 2 ${w / 2} 2 Q${w - 3} 2 ${w - 3} 8 L${w - 5} 30 Q${w / 2 + 3} 38 ${w / 2} 30 Q${w / 2 - 3} 38 5 30 Z`}
          strokeWidth={selected ? 2.4 : 1.4}
          className={status ? TOOTH_STYLE[status] : "fill-surface stroke-faint"}
        />
      </svg>
      <span className={cn("sv-num text-[10.5px]", selected ? "font-bold text-accent" : "text-muted")}>{n}</span>
    </button>
  );
}

export function DentalChartPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const money = useAppStore((s) => s.money);
  const [params] = useSearchParams();
  const [patientId, setPatientId] = useState(params.get("patient") ?? "");
  const [tooth, setTooth] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { data } = useRpc<Row[]>(patientId ? "dental.chart" : null, { patientId }, [reloadKey]);

  /** Latest status per tooth (most recent treatment wins, unfinished work shows first). */
  const status = useMemo(() => {
    const out: Record<number, string> = {};
    for (const r of data ?? []) {
      if (r.tooth === null) continue;
      if (!out[r.tooth] || r.status !== "done") out[r.tooth] = out[r.tooth] && out[r.tooth] !== "done" ? out[r.tooth] : r.status;
    }
    return out;
  }, [data]);
  const totals = useMemo(() => {
    const rows = (data ?? []).filter((r) => r.status !== "planned");
    return { fee: rows.reduce((s, r) => s + r.fee, 0), paid: rows.reduce((s, r) => s + r.paid, 0), planned: (data ?? []).filter((r) => r.status === "planned").reduce((s, r) => s + r.fee, 0) };
  }, [data]);

  return (
    <div className="sv-fade space-y-4">
      <PageHeader kicker={t("nav.group.care")} title={t("dental.chart")} description={t("dental.chartHint")} actions={<PatientPicker value={patientId} onChange={(id) => (setPatientId(id), setTooth(null))} />} />
      {!patientId ? (
        <EmptyState title={t("care.choosePatient")} body={t("dental.choosePatientBody")} />
      ) : (
        <>
          <section className="sv-panel p-5">
            <div className="flex flex-col items-center gap-3 overflow-x-auto">
              <div className="flex items-end gap-1.5">
                {UPPER.map((n) => (
                  <Tooth key={n} n={n} status={status[n]} selected={tooth === n} onClick={() => setTooth(tooth === n ? null : n)} />
                ))}
              </div>
              <div className="h-px w-full max-w-[720px] bg-line" />
              <div className="flex items-start gap-1.5 [&_svg]:rotate-180">
                {LOWER.map((n) => (
                  <Tooth key={n} n={n} status={status[n]} selected={tooth === n} onClick={() => setTooth(tooth === n ? null : n)} />
                ))}
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-[12px] text-muted">
              {(["planned", "in_progress", "done"] as const).map((s) => (
                <span key={s} className="inline-flex items-center gap-1.5">
                  <svg width="12" height="12">
                    <rect width="12" height="12" rx="3" className={TOOTH_STYLE[s]} />
                  </svg>
                  {optionLabel("status", s)}
                </span>
              ))}
              {tooth ? (
                <Button size="sm" variant="ghost" onClick={() => setTooth(null)}>
                  <X size={13} /> {t("dental.allTeeth")}
                </Button>
              ) : null}
            </div>
          </section>
          <StatRow>
            <Stat label={t("dental.realised")} value={money(totals.fee)} />
            <Stat label={t("field.paid")} value={money(totals.paid)} tone="ok" />
            <Stat label={t("field.due")} value={money(totals.fee - totals.paid)} tone={totals.fee - totals.paid > 0 ? "danger" : undefined} />
            <Stat label={t("dental.plannedAmount")} value={money(totals.planned)} />
          </StatRow>
          <ResourcePage
            key={`${patientId}-${tooth ?? "all"}`}
            resource="dental_treatments"
            title={tooth ? t("dental.toothTreatments", { n: tooth }) : t("res.dental_treatments.title")}
            fixedFilters={{ patientId, ...(tooth ? { tooth: String(tooth) } : {}) }}
            defaults={{ patientId, date: todayIso(), ...(tooth ? { tooth } : {}) }}
            hiddenFields={["patientId"]}
            reloadKey={reloadKey}
            onChanged={() => setReloadKey((k) => k + 1)}
            rowActions={(row, reload) => (
              <>
                {row.status !== "done" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-ok"
                    title={t("dental.markDone")}
                    onClick={async () => {
                      const done = async () => {
                        const full = await rpc<Row>("resource.get", { resource: "dental_treatments", id: row.id });
                        const { payload } = fromFormValues("dental_treatments", { ...toFormValues("dental_treatments", full, can), status: "done" }, can);
                        return rpc("resource.save", { resource: "dental_treatments", id: row.id, values: payload });
                      };
                      if (await act(done, t("dental.markedDone"))) {
                        reload();
                        setReloadKey((k) => k + 1);
                      }
                    }}
                  >
                    <CheckCircle2 size={14} />
                  </Button>
                ) : null}
                <DocButtons method="doc.careReceipt" payload={{ resource: "dental_treatments", id: row.id }} />
              </>
            )}
          />
        </>
      )}
    </div>
  );
}

export function DentalTreatmentsPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="dental_treatments"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso() }}
      rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "dental_treatments", id: row.id }} />}
    />
  );
}

export function DentalActsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="dental_acts" kicker={t("nav.group.care")} />;
}

/* ------------------------------------------------------------------ */
/* Pharmacy                                                            */
/* ------------------------------------------------------------------ */

export function LotsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="medicine_lots" kicker={t("nav.group.care")} defaults={{ receivedDate: todayIso() }} />;
}

export function PharmacyPrescriptionsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="pharmacy_prescriptions" kicker={t("nav.group.care")} defaults={{ date: todayIso() }} />;
}

export function ExpiryPage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const num = useAppStore((s) => s.num);
  const [days, setDays] = useState(90);
  const { data, error } = useRpc<Row[]>("pharmacy.expiry", { days });
  const expired = (data ?? []).filter((r) => r.daysLeft < 0);
  const columns = [
    { key: "productName", label: t("field.productId") },
    { key: "lotNumber", label: t("field.lotNumber") },
    { key: "expiryDate", label: t("field.expiryDate"), type: "date" as const, render: (r: Row) => date(r.expiryDate) },
    { key: "quantity", label: t("field.quantity"), type: "number" as const },
    {
      key: "daysLeft",
      label: t("field.daysLeft"),
      type: "number" as const,
      render: (r: Row) => <Badge tone={r.daysLeft < 0 ? "danger" : r.daysLeft <= 30 ? "warn" : "neutral"}>{r.daysLeft < 0 ? t("pharmacy.expiredSince", { n: -r.daysLeft }) : t("pharmacy.inDays", { n: r.daysLeft })}</Badge>,
      exportValue: (r: Row) => r.daysLeft,
    },
    { key: "supplierName", label: t("field.supplierId") },
  ];
  return (
    <div className="sv-fade space-y-4">
      <PageHeader
        kicker={t("nav.group.care")}
        title={t("pharmacy.expiryTitle")}
        description={t("pharmacy.expiryHint")}
        actions={
          <>
            <Select className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t("pharmacy.horizon")}>
              {[30, 90, 180, 365].map((d) => (
                <option key={d} value={d}>
                  {t("pharmacy.withinDays", { n: d })}
                </option>
              ))}
            </Select>
            <ExportMenu disabled={!data?.length} onExport={(f) => exportRows(t("pharmacy.expiryTitle"), columns, data ?? [], f)} />
          </>
        }
      />
      <StatRow>
        <Stat label={t("pharmacy.expired")} value={num(expired.length, 0)} tone={expired.length ? "danger" : undefined} />
        <Stat label={t("pharmacy.expiringSoon")} value={num((data ?? []).length - expired.length, 0)} tone="warn" />
      </StatRow>
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : null}
      <DataTable rows={data ?? []} rowKey={(r) => r.id} columns={columns} empty={t("pharmacy.noExpiry")} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Vet                                                                 */
/* ------------------------------------------------------------------ */

export function AnimalsPage() {
  const t = useAppStore((s) => s.t);
  const navigate = useNavigate();
  return <ResourcePage resource="animals" kicker={t("nav.group.care")} onRowClick={(r) => navigate(`/vet/animals/${r.id}`)} />;
}

export function VetVisitsPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="vet_visits"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso() }}
      rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "vet_visits", id: row.id }} />}
    />
  );
}

export function VaccinationsPage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const [tab, setTab] = useState<"due" | "all">("due");
  const { data } = useRpc<Row[]>(tab === "due" ? "vet.vaccines.due" : null, { days: 30 });
  return (
    <div className="sv-fade space-y-4">
      <Tabs
        tabs={[
          { id: "due", label: t("vet.dueTab") },
          { id: "all", label: t("res.vaccinations.title") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "due" ? (
        <>
          <PageHeader kicker={t("nav.group.care")} title={t("vet.dueTitle")} description={t("vet.dueHint")} />
          <DataTable
            rows={data ?? []}
            rowKey={(r) => r.id}
            empty={t("vet.noneDue")}
            columns={[
              { key: "animalName", label: t("field.animalId"), render: (r: Row) => <Link className="font-medium hover:underline" to={`/vet/animals/${r.animalId}`}>{r.animalName}</Link> },
              { key: "species", label: t("field.species"), render: (r: Row) => t(`opt.species.${r.species}`) },
              { key: "vaccine", label: t("field.vaccine") },
              { key: "nextDue", label: t("field.nextDue"), render: (r: Row) => <Badge tone={r.daysLeft < 0 ? "danger" : "warn"}>{date(r.nextDue)}</Badge> },
              { key: "ownerName", label: t("field.ownerName") },
              { key: "ownerPhone", label: t("field.ownerPhone"), render: (r: Row) => (r.ownerPhone ? <span className="inline-flex items-center gap-1"><Phone size={12} /> {r.ownerPhone}</span> : "") },
            ]}
          />
        </>
      ) : (
        <ResourcePage resource="vaccinations" kicker={t("nav.group.care")} defaults={{ date: todayIso() }} />
      )}
    </div>
  );
}

export function AnimalFilePage() {
  const { id = "" } = useParams();
  const t = useAppStore((s) => s.t);
  const [tab, setTab] = useState<"visits" | "vaccinations">("visits");
  const { data, error } = useRpc<{ animal: Row }>("vet.animal.history", { id });
  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!data) return <Skeleton className="h-60 w-full" />;
  const a = data.animal;
  return (
    <div className="sv-fade space-y-4">
      <Link to="/vet/animals" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-accent">
        <ArrowLeft size={14} className="sv-flip" /> {t("res.animals.title")}
      </Link>
      <section className="sv-panel flex flex-wrap items-center gap-5 p-5">
        <div className="grid h-14 w-14 place-items-center rounded-full bg-accent text-[22px] text-accent-ink">{(a.name?.[0] ?? "").toUpperCase()}</div>
        <div className="flex-1">
          <div className="text-[12px] text-faint">{a.code}</div>
          <h1 className="text-[22px]">{a.name}</h1>
          <div className="flex flex-wrap gap-x-4 text-[13px] text-muted">
            <span>{t(`opt.species.${a.species}`)}</span>
            {a.breed ? <span>{a.breed}</span> : null}
            {a.sex ? <span>{t(`opt.sex.${a.sex}`)}</span> : null}
            {a.microchip ? <span>{t("field.microchip")} : {a.microchip}</span> : null}
          </div>
        </div>
        <div className="text-end text-[13px]">
          <div className="text-faint">{t("field.ownerName")}</div>
          <div className="font-medium">{a.owner_name}</div>
          {a.owner_phone ? <div className="text-muted">{a.owner_phone}</div> : null}
        </div>
      </section>
      <Tabs
        tabs={[
          { id: "visits", label: t("res.vet_visits.title") },
          { id: "vaccinations", label: t("res.vaccinations.title") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "visits" ? (
        <ResourcePage
          resource="vet_visits"
          title={t("res.vet_visits.title")}
          fixedFilters={{ animalId: id }}
          defaults={{ animalId: id, date: todayIso() }}
          hiddenFields={["animalId"]}
          rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "vet_visits", id: row.id }} />}
        />
      ) : (
        <ResourcePage resource="vaccinations" title={t("res.vaccinations.title")} fixedFilters={{ animalId: id }} defaults={{ animalId: id, date: todayIso() }} hiddenFields={["animalId"]} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lab                                                                 */
/* ------------------------------------------------------------------ */

export function LabRequestsPage() {
  const t = useAppStore((s) => s.t);
  const navigate = useNavigate();
  return (
    <ResourcePage
      resource="lab_requests"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso() }}
      onRowClick={(r) => navigate(`/lab/requests/${r.id}`)}
      canDelete={(r) => r.status === "received" || r.status === "in_progress"}
    />
  );
}

export function LabTestsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="lab_tests" kicker={t("nav.group.care")} />;
}

interface LabDetail {
  request: Row;
  patient: Row | null;
  results: Row[];
}

const LAB_TONE: Record<string, "neutral" | "warn" | "accent" | "ok"> = { received: "neutral", in_progress: "warn", validated: "accent", delivered: "ok" };

export function LabRequestPage() {
  const { id = "" } = useParams();
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const date = useAppStore((s) => s.date);
  const can = useAppStore((s) => s.can);
  const { data, error, reload } = useRpc<LabDetail>("lab.request.detail", { id });
  const [values, setValues] = useState<Record<string, { value: string; comment: string }>>({});
  const [picker, setPicker] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setValues(Object.fromEntries(data.results.map((r) => [r.id, { value: r.value ?? "", comment: r.comment ?? "" }])));
  }, [data]);

  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!data) return <Skeleton className="h-72 w-full" />;
  const r = data.request;
  const locked = r.status === "validated" || r.status === "delivered";
  const editable = !locked && can("lab.write");
  const dirty = data.results.some((x) => (values[x.id]?.value ?? "") !== (x.value ?? "") || (values[x.id]?.comment ?? "") !== (x.comment ?? ""));

  const save = async () => {
    setSaving(true);
    const ok = await act(
      () => rpc("lab.results.save", { id, results: data.results.map((x) => ({ id: x.id, value: values[x.id]?.value ?? "", comment: values[x.id]?.comment ?? "" })) }),
      t("lab.saved"),
    );
    setSaving(false);
    if (ok) void reload();
    return ok;
  };
  const range = (x: Row) => x.refText || (x.refLow !== null && x.refHigh !== null ? `${x.refLow} – ${x.refHigh}` : x.refLow !== null ? `≥ ${x.refLow}` : x.refHigh !== null ? `≤ ${x.refHigh}` : "");
  const sections = LAB_SECTIONS.filter((s) => data.results.some((x) => x.section === s));

  return (
    <div className="sv-fade space-y-4">
      <Link to="/lab/requests" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-accent">
        <ArrowLeft size={14} className="sv-flip" /> {t("res.lab_requests.title")}
      </Link>
      <section className="sv-panel flex flex-wrap items-start gap-5 p-5">
        <div className="grid h-12 w-12 place-items-center rounded-full bg-accent/12 text-accent">
          <FlaskConical size={22} />
        </div>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-[22px]">{r.reference}</h1>
            <Badge tone={LAB_TONE[r.status]}>{optionLabel("status", r.status)}</Badge>
            {r.urgent ? <Badge tone="danger">{t("field.urgent")}</Badge> : null}
          </div>
          <div className="text-[13px] text-muted">
            {data.patient ? (
              <Link to={`/care/patients/${data.patient.id}`} className="font-medium text-ink hover:underline">
                {data.patient.lastName} {data.patient.firstName}
              </Link>
            ) : null}{" "}
            · {date(r.date)} {r.prescriber ? `· ${t("field.prescriber")} : ${r.prescriber}` : ""}
          </div>
        </div>
        <div className="text-end">
          <div className="text-[12px] text-faint">{t("field.total")}</div>
          <div className="sv-num text-[20px] font-semibold">{money(r.total)}</div>
          <div className="text-[12px] text-muted">
            {t("field.paid")} {money(r.paid)}
          </div>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        {editable ? (
          <Button onClick={() => setPicker(true)}>
            <Plus size={15} /> {t("lab.addTests")}
          </Button>
        ) : null}
        {editable && data.results.length ? (
          <Button variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()}>
            <Save size={15} /> {t("lab.saveResults")}
          </Button>
        ) : null}
        {!locked && can("lab.validate") && data.results.length ? (
          <Button
            variant="success"
            onClick={async () => {
              if (dirty && !(await save())) return;
              if (await act(() => rpc("lab.request.validate", { id }), t("lab.validated"))) void reload();
            }}
          >
            <CheckCircle2 size={15} /> {t("lab.validate")}
          </Button>
        ) : null}
        {r.status === "validated" && can("lab.write") ? (
          <Button onClick={async () => (await act(() => rpc("lab.request.deliver", { id }), t("lab.delivered"))) && void reload()}>
            <Send size={15} /> {t("lab.deliver")}
          </Button>
        ) : null}
        <div className="ms-auto flex items-center gap-1">
          <span className="text-[12px] text-muted">{t("doc.health.labReport")}</span>
          <DocButtons method="doc.labReport" payload={{ id }} />
          <span className="ms-3 text-[12px] text-muted">{t("doc.health.receipt")}</span>
          <DocButtons method="doc.careReceipt" payload={{ resource: "lab_requests", id }} />
        </div>
      </div>

      {data.results.length ? (
        sections.map((section) => (
          <section key={section} className="sv-panel overflow-hidden">
            <h2 className="border-b border-line bg-raised/60 px-5 py-2 text-[12px] font-semibold tracking-wide text-accent uppercase">{t(`opt.section.${section}`)}</h2>
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-start text-[11.5px] text-muted">
                  <th className="px-5 py-2 text-start font-medium">{t("doc.health.test")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("doc.health.result")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("field.unit")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("doc.health.reference")}</th>
                  <th className="px-3 py-2 text-start font-medium">{t("field.comment")}</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {data.results
                  .filter((x) => x.section === section)
                  .map((x) => (
                    <tr key={x.id} className="border-t border-line">
                      <td className="px-5 py-2">
                        <div className="font-medium">{x.name}</div>
                        <div className="text-[11px] text-faint">{x.code}</div>
                      </td>
                      <td className="px-3 py-2">
                        {editable ? (
                          <Input
                            className={cn("w-32", x.flag === "high" || x.flag === "low" ? "border-danger text-danger" : "")}
                            value={values[x.id]?.value ?? ""}
                            onChange={(e) => setValues((v) => ({ ...v, [x.id]: { ...(v[x.id] ?? { comment: "" }), value: e.target.value } }))}
                            aria-label={x.name}
                          />
                        ) : (
                          <span className={cn("sv-num font-semibold", (x.flag === "high" || x.flag === "low") && "text-danger")}>{x.value}</span>
                        )}
                        {x.flag && x.flag !== "normal" ? <span className="ms-2 text-[11px] font-semibold text-danger">{t(`opt.flag.${x.flag}`)}</span> : null}
                      </td>
                      <td className="px-3 py-2 text-muted">{x.unit}</td>
                      <td className="px-3 py-2 text-muted">{range(x)}</td>
                      <td className="px-3 py-2">
                        {editable ? (
                          <Input value={values[x.id]?.comment ?? ""} onChange={(e) => setValues((v) => ({ ...v, [x.id]: { ...(v[x.id] ?? { value: "" }), comment: e.target.value } }))} aria-label={t("field.comment")} />
                        ) : (
                          <span className="text-muted">{x.comment}</span>
                        )}
                      </td>
                      <td className="px-2">
                        {editable ? (
                          <Button size="sm" variant="ghost" className="text-danger" title={t("common.delete")} onClick={async () => (await act(() => rpc("lab.result.remove", { id: x.id }))) && void reload()}>
                            <Trash2 size={14} />
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))
      ) : (
        <EmptyState icon={<FlaskConical size={28} />} title={t("lab.noTests")} body={t("lab.noTestsBody")} />
      )}
      <TestPicker
        open={picker}
        existing={data.results.map((x) => x.testId)}
        onClose={() => setPicker(false)}
        onPick={async (ids) => {
          if (await act(() => rpc("lab.request.addTests", { id, testIds: ids }), t("lab.testsAdded"))) {
            setPicker(false);
            void reload();
          }
        }}
      />
    </div>
  );
}

function TestPicker({ open, existing, onClose, onPick }: { open: boolean; existing: string[]; onClose: () => void; onPick: (ids: string[]) => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const { data } = useRpc<{ rows: Row[] }>(open ? "resource.list" : null, { resource: "lab_tests", pageSize: 1000, filters: { active: true }, sort: "name" });
  useEffect(() => {
    if (open) (setPicked([]), setSearch(""));
  }, [open]);
  const rows = (data?.rows ?? []).filter((r) => !existing.includes(r.id) && `${r.code ?? ""} ${r.name}`.toLowerCase().includes(search.toLowerCase()));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("lab.addTests")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!picked.length} onClick={() => onPick(picked)}>
            <PackageCheck size={15} /> {t("lab.addSelected", { n: picked.length })}
          </Button>
        </>
      }
    >
      <Input autoFocus placeholder={t("common.search")} value={search} onChange={(e) => setSearch(e.target.value)} className="mb-3" />
      <div className="max-h-[50vh] space-y-1 overflow-y-auto">
        {rows.length ? (
          rows.map((r) => (
            <label key={r.id} className="flex cursor-pointer items-center gap-3 rounded-[var(--sv-radius)] px-2 py-1.5 hover:bg-raised">
              <input type="checkbox" checked={picked.includes(r.id)} onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
              <span className="flex-1">
                <span className="font-medium">{r.name}</span> <span className="text-[11px] text-faint">{r.code}</span>
                <span className="block text-[11px] text-muted">{t(`opt.section.${r.section}`)}</span>
              </span>
              <span className="sv-num text-[12px] text-muted">{money(r.price)}</span>
            </label>
          ))
        ) : (
          <p className="py-6 text-center text-muted">{t("lab.noCatalog")}</p>
        )}
      </div>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ */
/* Physio                                                              */
/* ------------------------------------------------------------------ */

export function PhysioPlansPage() {
  const t = useAppStore((s) => s.t);
  const navigate = useNavigate();
  return <ResourcePage resource="physio_plans" kicker={t("nav.group.care")} defaults={{ startDate: todayIso() }} onRowClick={(r) => navigate(`/physio/plans/${r.id}`)} />;
}

export function PhysioSessionsPage() {
  const t = useAppStore((s) => s.t);
  return (
    <ResourcePage
      resource="physio_sessions"
      kicker={t("nav.group.care")}
      defaults={{ date: todayIso() }}
      rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "physio_sessions", id: row.id }} />}
    />
  );
}

export function PhysioPlanPage() {
  const { id = "" } = useParams();
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const [reloadKey, setReloadKey] = useState(0);
  const { data: plan, error } = useRpc<Row>("resource.get", { resource: "physio_plans", id }, [reloadKey]);
  const { data: sessions } = useRpc<{ rows: Row[] }>("resource.list", { resource: "physio_sessions", filters: { planId: id }, pageSize: 500, sort: "date", dir: "asc" }, [reloadKey]);
  const { data: patient } = useRpc<Row>(plan?.patientId ? "resource.get" : null, { resource: "patients", id: plan?.patientId });
  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!plan) return <Skeleton className="h-60 w-full" />;
  const rows = sessions?.rows ?? [];
  const done = rows.length;
  const pct = Math.min(100, Math.round((done / Math.max(1, plan.sessionsPrescribed)) * 100));
  const pains = rows.filter((r) => r.painAfter !== null && r.painAfter !== undefined);
  return (
    <div className="sv-fade space-y-4">
      <Link to="/physio/plans" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-accent">
        <ArrowLeft size={14} className="sv-flip" /> {t("res.physio_plans.title")}
      </Link>
      <section className="sv-panel p-5">
        <div className="flex flex-wrap items-start gap-5">
          <div className="flex-1">
            <div className="text-[12px] text-faint">{patient ? `${patient.lastName} ${patient.firstName}` : ""}</div>
            <h1 className="text-[22px]">{plan.diagnosis}</h1>
            <div className="text-[13px] text-muted">
              {date(plan.startDate)} {plan.prescriber ? `· ${t("field.prescriber")} : ${plan.prescriber}` : ""}
            </div>
          </div>
          <Badge tone={plan.status === "active" ? "accent" : plan.status === "completed" ? "ok" : "danger"}>{optionLabel("status", plan.status)}</Badge>
        </div>
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-[12px] text-muted">
            <span>{t("physio.progress")}</span>
            <span className="sv-num">
              {done} / {plan.sessionsPrescribed}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-raised">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        </div>
        {pains.length ? (
          <div className="mt-5">
            <div className="mb-2 text-[12px] text-muted">{t("physio.painCurve")}</div>
            <div className="flex h-24 items-end gap-1.5">
              {pains.map((s) => (
                <div key={s.id} className="flex flex-1 flex-col items-center gap-1" title={`${date(s.date)} : ${s.painBefore ?? "?"} → ${s.painAfter}`}>
                  <div className="w-full max-w-6 rounded-t bg-accent/70" style={{ height: `${(Number(s.painAfter) / 10) * 80 + 4}px` }} />
                  <span className="sv-num text-[10px] text-faint">{s.painAfter}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </section>
      <ResourcePage
        resource="physio_sessions"
        title={t("res.physio_sessions.title")}
        fixedFilters={{ planId: id }}
        defaults={{ planId: id, date: todayIso(), practitionerId: plan.practitionerId ?? "" }}
        hiddenFields={["planId"]}
        canCreate={plan.status === "active"}
        onChanged={() => setReloadKey((k) => k + 1)}
        rowActions={(row) => <DocButtons method="doc.careReceipt" payload={{ resource: "physio_sessions", id: row.id }} />}
      />
    </div>
  );
}
