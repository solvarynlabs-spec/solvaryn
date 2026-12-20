import { useState } from "react";
import { Check, X } from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, useRpc } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Select } from "@/shared/ui/input";
import { Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { DataTable } from "@/shared/data/DataTable";
import { MonthCalendar, monthRange } from "@/shared/data/MonthCalendar";
import { ResourcePage } from "@/shared/data/ResourcePage";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";

type Row = Record<string, any>;

export function EmployeesPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="employees" kicker={t("nav.group.people")} />;
}

export function DepartmentsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="departments" kicker={t("nav.group.people")} />;
}

export function LeavesPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const [tab, setTab] = useState<"requests" | "calendar" | "balances" | "types">("requests");
  return (
    <div className="sv-fade">
      <Tabs
        tabs={[
          { id: "requests", label: t("hr.requests") },
          { id: "calendar", label: t("calendar.view") },
          { id: "balances", label: t("hr.balances") },
          ...(can("hr.write") ? [{ id: "types" as const, label: t("res.leave_types.title") }] : []),
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "requests" ? (
        <ResourcePage
          resource="leave_requests"
          kicker={t("nav.group.people")}
          canDelete={(r) => r.status === "pending"}
          rowActions={(row, reload) =>
            can("hr.approve") && row.status === "pending" ? (
              <>
                <Button size="sm" variant="ghost" className="text-ok" title={t("hr.approve")} onClick={async () => (await act(() => rpc("hr.leave.decide", { id: row.id, decision: "approved" }), t("hr.approved"))) && reload()}>
                  <Check size={14} />
                </Button>
                <Button size="sm" variant="ghost" className="text-danger" title={t("hr.reject")} onClick={async () => (await act(() => rpc("hr.leave.decide", { id: row.id, decision: "rejected" }), t("hr.rejected"))) && reload()}>
                  <X size={14} />
                </Button>
              </>
            ) : null
          }
        />
      ) : tab === "calendar" ? (
        <LeaveCalendar />
      ) : tab === "balances" ? (
        <Balances />
      ) : (
        <ResourcePage resource="leave_types" kicker={t("nav.group.people")} />
      )}
    </div>
  );
}

function LeaveCalendar() {
  const t = useAppStore((s) => s.t);
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const { data } = useRpc<Row[]>("hr.calendar", monthRange(month));
  return (
    <>
      <PageHeader kicker={t("nav.group.people")} title={t("hr.calendarTitle")} />
      <MonthCalendar
        month={month}
        onMonth={setMonth}
        renderDay={(iso) =>
          (data ?? [])
            .filter((l) => l.startDate <= iso && l.endDate >= iso)
            .map((l) => (
              <div key={l.id} title={`${l.employeeName} — ${l.leaveType}`} className={cn("truncate rounded px-1 py-0.5 text-[11px]", l.status === "approved" ? "bg-accent/15 text-ink" : "bg-warn/15 text-warn")}>
                {l.employeeName}
              </div>
            ))
        }
      />
    </>
  );
}

function Balances() {
  const t = useAppStore((s) => s.t);
  const year0 = new Date().getFullYear();
  const [year, setYear] = useState(year0);
  const { data } = useRpc<Row[]>("hr.leave.balances", { year });
  const columns = [
    { key: "employeeName", label: t("field.employeeId") },
    { key: "leaveType", label: t("field.leaveTypeId") },
    { key: "entitled", label: t("hr.entitled"), type: "number" as const },
    { key: "taken", label: t("hr.taken"), type: "number" as const },
    { key: "pending", label: t("status.pending"), type: "number" as const },
    { key: "remaining", label: t("hr.remaining"), type: "number" as const, render: (r: Row) => <span className={r.entitled - r.taken < 0 ? "text-danger" : ""}>{r.entitled - r.taken}</span>, exportValue: (r: Row) => r.entitled - r.taken },
  ];
  return (
    <>
      <PageHeader
        kicker={t("nav.group.people")}
        title={t("hr.balances")}
        actions={
          <>
            <Select className="w-auto" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t("common.year")}>
              {[year0 + 1, year0, year0 - 1, year0 - 2].map((y) => (
                <option key={y}>{y}</option>
              ))}
            </Select>
            <ExportMenu disabled={!data?.length} onExport={(f) => exportRows(`${t("hr.balances")} ${year}`, columns, data ?? [], f)} />
          </>
        }
      />
      <DataTable rows={data ?? []} rowKey={(r) => `${r.employeeId}-${r.leaveTypeId}`} columns={columns} empty={t("table.noResults")} />
    </>
  );
}

