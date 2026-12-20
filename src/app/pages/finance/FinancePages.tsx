import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { Dialog } from "@/shared/ui/dialog";
import { Field, Input, Select } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { Stat, StatRow, Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { DataTable } from "@/shared/data/DataTable";
import { MoneyBarChart } from "@/shared/data/charts";
import { DateRange } from "@/shared/data/Toolbar";
import { ResourcePage } from "@/shared/data/ResourcePage";

type Row = Record<string, any>;

function yearStart() {
  return `${todayIso().slice(0, 4)}-01-01`;
}

export function FinanceOverviewPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const can = useAppStore((s) => s.can);
  const [range, setRange] = useState({ from: yearStart(), to: todayIso() });
  const [transfer, setTransfer] = useState(false);
  const { data, reload } = useRpc<{ accounts: Row[]; totals: { income: number; expense: number }; byCategory: Row[]; monthly: Row[] }>("finance.summary", range);
  return (
    <div className="sv-fade space-y-4">
      <PageHeader
        kicker={t("nav.group.finance")}
        title={t("nav.financeOverview")}
        description={t("finance.description")}
        actions={
          <>
            <DateRange from={range.from} to={range.to} onChange={(from, to) => from && to && setRange({ from, to })} />
            {can("finance.write") ? (
              <Button variant="primary" onClick={() => setTransfer(true)}>
                <ArrowLeftRight size={15} /> {t("finance.transfer")}
              </Button>
            ) : null}
          </>
        }
      />
      {data ? (
        <>
          <StatRow>
            <Stat label={t("finance.income")} value={money(data.totals.income)} tone="ok" />
            <Stat label={t("finance.expense")} value={money(data.totals.expense)} tone="danger" />
            <Stat label={t("finance.result")} value={money(data.totals.income - data.totals.expense)} />
            <Stat label={t("dashboard.cash")} value={money(data.accounts.reduce((s, a) => s + a.balance, 0))} />
          </StatRow>
          <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
            <section className="sv-panel p-5">
              <h2 className="mb-3 text-[15px]">{t("finance.monthly")}</h2>
              <MoneyBarChart
                data={data.monthly}
                xKey="month"
                series={[
                  { key: "income", label: t("finance.income") },
                  { key: "expense", label: t("finance.expense") },
                ]}
              />
            </section>
            <section className="space-y-2">
              <h2 className="text-[15px]">{t("nav.accounts")}</h2>
              <DataTable
                dense
                rows={data.accounts}
                columns={[
                  { key: "name", label: t("field.name") },
                  { key: "kind", label: t("field.kind"), render: (r) => t(`opt.kind.${r.kind}`) },
                  { key: "balance", label: t("field.balance"), type: "money" },
                ]}
              />
            </section>
          </div>
          <section>
            <h2 className="mb-2 text-[15px]">{t("finance.byCategory")}</h2>
            <DataTable
              dense
              rowKey={(r) => `${r.name}-${r.kind}`}
              rows={data.byCategory}
              empty={t("table.noResults")}
              columns={[
                { key: "name", label: t("field.categoryId") },
                { key: "kind", label: t("field.kind"), render: (r) => t(`opt.kind.${r.kind}`) },
                { key: "amount", label: t("field.amount"), type: "money" },
              ]}
            />
          </section>
        </>
      ) : null}
      <TransferDialog open={transfer} onClose={() => setTransfer(false)} onDone={() => void reload()} />
    </div>
  );
}

function TransferDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const t = useAppStore((s) => s.t);
  const accounts = useRpc<{ id: string; label: string }[]>(open ? "resource.options" : null, { resource: "finance_accounts" });
  const [form, setForm] = useState({ fromAccountId: "", toAccountId: "", date: todayIso(), label: "" });
  const [amount, setAmount] = useState<number | null>(null);
  const valid = form.fromAccountId && form.toAccountId && form.fromAccountId !== form.toAccountId && amount && amount > 0 && form.label.trim();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t("finance.transfer")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!valid}
            onClick={async () => {
              if (await act(() => rpc("finance.transfer", { ...form, amount }), t("common.saved"))) {
                onDone();
                onClose();
                setAmount(null);
              }
            }}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {(["fromAccountId", "toAccountId"] as const).map((k) => (
          <Field key={k} label={t(`finance.${k}`)} required>
            <Select value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })}>
              <option value="">{t("common.choose")}</option>
              {(accounts.data ?? []).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
        ))}
        <Field label={t("field.amount")} required>
          <MoneyInput value={amount} onChange={setAmount} />
        </Field>
        <Field label={t("field.date")} required>
          <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </Field>
        <Field label={t("field.label")} required>
          <Input value={form.label} maxLength={160} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

export function TransactionsPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="finance_transactions" kicker={t("nav.group.finance")} canDelete={(r) => r.source === "manual"} />;
}

export function AccountsPage() {
  const t = useAppStore((s) => s.t);
  const [tab, setTab] = useState<"accounts" | "categories">("accounts");
  return (
    <div>
      <Tabs
        tabs={[
          { id: "accounts", label: t("nav.accounts") },
          { id: "categories", label: t("res.finance_categories.title") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "accounts" ? <ResourcePage resource="finance_accounts" kicker={t("nav.group.finance")} /> : <ResourcePage resource="finance_categories" kicker={t("nav.group.finance")} />}
    </div>
  );
}
