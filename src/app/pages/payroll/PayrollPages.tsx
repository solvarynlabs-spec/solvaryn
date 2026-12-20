import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Calculator, CheckCircle2, FileDown, Plus, Printer, RefreshCw, RotateCcw, Trash2, Wallet } from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { ErrorState } from "@/shared/ui/empty-state";
import { Field, Input, Select } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { Stat, StatRow } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { DataTable, StatusBadge, type Column } from "@/shared/data/DataTable";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";

type Row = Record<string, any>;

export function PayrollRunsPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const { data, error, reload } = useRpc<Row[]>("payroll.runs.list");
  const [creating, setCreating] = useState(false);
  const [simulate, setSimulate] = useState(false);
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const columns: Column<Row>[] = [
    { key: "period", label: t("payroll.period") },
    { key: "status", label: t("status.label"), type: "status" },
    { key: "count", label: t("payroll.payslips"), type: "integer" },
    { key: "totalGross", label: t("payroll.gross"), type: "money" },
    { key: "totalNet", label: t("payroll.totalNet"), type: "money" },
    { key: "totalEmployerCost", label: t("payroll.employerCost"), type: "money" },
    { key: "paidAt", label: t("payroll.paidAt"), type: "date" },
  ];
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.people")}
        title={t("nav.payroll")}
        description={t("payroll.description")}
        actions={
          <>
            <Button onClick={() => setSimulate(true)}>
              <Calculator size={15} /> {t("payroll.simulator")}
            </Button>
            <ExportMenu disabled={!data?.length} onExport={(f) => exportRows(t("nav.payroll"), columns, data ?? [], f)} />
            {can("payroll.write") ? (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus size={15} /> {t("payroll.newRun")}
              </Button>
            ) : null}
          </>
        }
      />
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : <DataTable rows={data ?? []} columns={columns} onRowClick={(r) => navigate(`/payroll/${r.id}`)} empty={t("payroll.none")} />}
      <Dialog
        open={creating}
        onClose={() => setCreating(false)}
        size="sm"
        title={t("payroll.newRun")}
        footer={
          <>
            <Button onClick={() => setCreating(false)}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              onClick={async () => {
                const r = await act(() => rpc<{ id: string }>("payroll.run.create", { period }), t("payroll.created"));
                if (r) {
                  setCreating(false);
                  void reload();
                  navigate(`/payroll/${r.id}`);
                }
              }}
            >
              {t("common.create")}
            </Button>
          </>
        }
      >
        <Field label={t("payroll.period")} hint={t("payroll.periodHint")}>
          <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
        </Field>
      </Dialog>
      <SimulatorDialog open={simulate} onClose={() => setSimulate(false)} />
    </div>
  );
}

function SimulatorDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [base, setBase] = useState<number | null>(5000000);
  const [bonus, setBonus] = useState<number | null>(0);
  const [allowance, setAllowance] = useState<number | null>(0);
  const [absence, setAbsence] = useState("0");
  const { data } = useRpc<Row>(open ? "payroll.simulate" : null, {
    baseSalary: base ?? 0,
    cotisableBonus: bonus ?? 0,
    nonCotisableAllowance: allowance ?? 0,
    absenceDays: Math.min(31, Math.max(0, Number(absence) || 0)),
  });
  return (
    <Dialog open={open} onClose={onClose} title={t("payroll.simulator")} description={t("payroll.simulatorHint")}>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="space-y-3">
          <Field label={t("field.baseSalary")}>
            <MoneyInput value={base} onChange={setBase} autoFocus />
          </Field>
          <Field label={t("field.cotisableBonus")}>
            <MoneyInput value={bonus} onChange={setBonus} />
          </Field>
          <Field label={t("field.nonCotisableAllowance")}>
            <MoneyInput value={allowance} onChange={setAllowance} />
          </Field>
          <Field label={t("payroll.absenceDays")}>
            <Input inputMode="decimal" value={absence} onChange={(e) => setAbsence(e.target.value)} />
          </Field>
        </div>
        {data ? (
          <dl className="space-y-1.5 rounded-[var(--sv-radius)] bg-raised/50 p-4 text-[13px]">
            {(
              [
                ["payroll.baseEarned", data.baseEarned],
                ["payroll.gross", data.gross],
                ["payroll.employeeSocial", -data.employeeSocial],
                ["payroll.taxable", data.taxable],
                ["payroll.incomeTax", -data.incomeTax],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <dt className="text-muted">{t(k)}</dt>
                <dd className="sv-num">{money(v)}</dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-line pt-2 text-[16px] font-semibold">
              <dt>{t("payroll.net")}</dt>
              <dd className="sv-num">{money(data.net)}</dd>
            </div>
            <div className="flex justify-between text-muted">
              <dt>{t("payroll.employerSocial")}</dt>
              <dd className="sv-num">{money(data.employerSocial)}</dd>
            </div>
            <div className="flex justify-between">
              <dt>{t("payroll.employerCost")}</dt>
              <dd className="sv-num">{money(data.employerCost)}</dd>
            </div>
          </dl>
        ) : null}
      </div>
    </Dialog>
  );
}

export function PayrollRunPage() {
  const { id } = useParams();
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const can = useAppStore((s) => s.can);
  const isActive = useAppStore((s) => s.isActive);
  const navigate = useNavigate();
  const { data, error, reload } = useRpc<{ run: Row; payslips: Row[]; sums: Row }>("payroll.run.get", { id });
  const [editing, setEditing] = useState<Row | null>(null);
  const [paying, setPaying] = useState(false);
  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!data) return <p className="py-10 text-center text-muted">{t("common.loading")}</p>;
  const run = data.run;
  const draft = run.status === "draft";
  const exec = async (method: string, payload: Row, msg: string, ask?: { title: string; body: string; danger?: boolean }) => {
    if (ask && !(await confirm(ask))) return false;
    const r = await act(() => rpc(method, payload), msg);
    if (r !== undefined) void reload();
    return r !== undefined;
  };
  const columns: Column<Row>[] = [
    { key: "matricule", label: t("field.matricule") },
    { key: "employeeName", label: t("field.employeeId") },
    { key: "departmentName", label: t("field.departmentId") },
    { key: "absenceDays", label: t("payroll.absenceDays"), type: "number" },
    { key: "gross", label: t("payroll.gross"), type: "money" },
    { key: "employeeSocial", label: t("payroll.employeeSocial"), type: "money" },
    { key: "incomeTax", label: t("payroll.incomeTax"), type: "money" },
    { key: "net", label: t("payroll.net"), type: "money" },
    { key: "employerSocial", label: t("payroll.employerSocial"), type: "money" },
  ];
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.payroll")}
        title={`${t("payroll.period")} ${run.period}`}
        actions={
          <>
            <Button onClick={() => navigate("/payroll")}>
              <ArrowLeft size={15} className="sv-flip" /> {t("common.back")}
            </Button>
            <ExportMenu onExport={(f) => exportRows(`${t("nav.payroll")} ${run.period}`, columns, data.payslips, f)} />
            {draft && can("payroll.write") ? (
              <>
                <Button variant="ghost" aria-label={t("common.delete")} onClick={async () => (await exec("payroll.run.delete", { id: run.id }, t("common.deleted"), { title: t("common.deleteTitle"), body: t("payroll.deleteBody"), danger: true })) && navigate("/payroll")}>
                  <Trash2 size={15} />
                </Button>
                <Button onClick={() => void exec("payroll.run.recompute", { id: run.id, refreshRules: true }, t("payroll.recomputed"), { title: t("payroll.recompute"), body: t("payroll.recomputeBody") })}>
                  <RefreshCw size={15} /> {t("payroll.recompute")}
                </Button>
              </>
            ) : null}
            {draft && can("payroll.validate") ? (
              <Button variant="primary" onClick={() => void exec("payroll.run.validate", { id: run.id }, t("payroll.validated"), { title: t("payroll.validate"), body: t("payroll.validateBody") })}>
                <CheckCircle2 size={15} /> {t("common.validate")}
              </Button>
            ) : null}
            {run.status === "validated" && can("payroll.validate") ? (
              <>
                <Button onClick={() => void exec("payroll.run.reopen", { id: run.id }, t("payroll.reopened"))}>
                  <RotateCcw size={15} /> {t("payroll.reopen")}
                </Button>
                <Button variant="primary" onClick={() => setPaying(true)}>
                  <Wallet size={15} /> {t("payroll.markPaid")}
                </Button>
              </>
            ) : null}
          </>
        }
      />
      <div className="mb-4">
        <StatusBadge status={run.status} />
      </div>
      <StatRow className="mb-4">
        <Stat label={t("payroll.gross")} value={money(data.sums.gross)} />
        <Stat label={t("payroll.employeeSocial")} value={money(data.sums.employeeSocial)} />
        <Stat label={t("payroll.incomeTax")} value={money(data.sums.incomeTax)} />
        <Stat label={t("payroll.totalNet")} value={money(data.sums.net)} />
        <Stat label={t("payroll.employerCost")} value={money(data.sums.gross + data.sums.employerSocial)} />
      </StatRow>
      <DataTable
        rows={data.payslips}
        columns={columns}
        onRowClick={draft && can("payroll.write") ? setEditing : undefined}
        empty={t("payroll.noEmployees")}
        actions={(r) => (
          <div className="flex justify-end gap-0.5">
            <Button size="sm" variant="ghost" title={t("export.print")} onClick={() => void act(() => rpc("doc.payslip", { id: r.id, action: "print" }))}>
              <Printer size={14} />
            </Button>
            <Button size="sm" variant="ghost" title="PDF" onClick={() => void act(() => rpc("doc.payslip", { id: r.id, action: "pdf" }))}>
              <FileDown size={14} />
            </Button>
          </div>
        )}
      />
      <PayslipDialog slip={editing} onClose={() => setEditing(null)} onSaved={() => void reload()} />
      <PayDialog open={paying} onClose={() => setPaying(false)} withAccount={isActive("finance")} onPay={async (accountId) => (await exec("payroll.run.pay", { id: run.id, accountId }, t("payroll.paid"))) && setPaying(false)} />
    </div>
  );
}

function PayslipDialog({ slip, onClose, onSaved }: { slip: Row | null; onClose: () => void; onSaved: () => void }) {
  const t = useAppStore((s) => s.t);
  const [absence, setAbsence] = useState("0");
  const [bonus, setBonus] = useState<number | null>(0);
  const [allowance, setAllowance] = useState<number | null>(0);
  useEffect(() => {
    if (slip) {
      setAbsence(String(slip.absenceDays));
      setBonus(slip.cotisableBonus);
      setAllowance(slip.nonCotisableAllowance);
    }
  }, [slip]);
  return (
    <Dialog
      open={Boolean(slip)}
      onClose={onClose}
      size="sm"
      title={slip?.employeeName ?? ""}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            onClick={async () => {
              const ok = await act(
                () => rpc("payroll.payslip.update", { id: slip!.id, absenceDays: Math.min(31, Math.max(0, Number(absence.replace(",", ".")) || 0)), cotisableBonus: bonus ?? 0, nonCotisableAllowance: allowance ?? 0 }),
                t("common.saved"),
              );
              if (ok) {
                onSaved();
                onClose();
              }
            }}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("payroll.absenceDays")} hint={t("payroll.absenceHint")}>
          <Input inputMode="decimal" value={absence} onChange={(e) => setAbsence(e.target.value)} />
        </Field>
        <Field label={t("field.cotisableBonus")}>
          <MoneyInput value={bonus} onChange={setBonus} />
        </Field>
        <Field label={t("field.nonCotisableAllowance")}>
          <MoneyInput value={allowance} onChange={setAllowance} />
        </Field>
      </div>
    </Dialog>
  );
}

function PayDialog({ open, onClose, onPay, withAccount }: { open: boolean; onClose: () => void; onPay: (accountId: string | null) => void; withAccount: boolean }) {
  const t = useAppStore((s) => s.t);
  const accounts = useRpc<{ id: string; label: string }[]>(open && withAccount ? "resource.options" : null, { resource: "finance_accounts" });
  const [accountId, setAccountId] = useState("");
  useEffect(() => setAccountId(accounts.data?.[0]?.id ?? ""), [accounts.data]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t("payroll.markPaid")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={() => onPay(accountId || null)}>
            {t("common.confirm")}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">{t("payroll.payBody")}</p>
      {withAccount ? (
        <Field label={t("field.accountId")}>
          <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {(accounts.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </Dialog>
  );
}
