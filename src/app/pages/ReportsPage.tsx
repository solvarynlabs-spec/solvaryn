import { useState } from "react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { useRpc } from "@/lib/hooks";
import { Select } from "@/shared/ui/input";
import { Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { DataTable, type Column } from "@/shared/data/DataTable";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";
import { MoneyBarChart } from "@/shared/data/charts";
import { DateRange } from "@/shared/data/Toolbar";

type Row = Record<string, any>;
type Tab = "revenue" | "products" | "vat" | "receivables" | "stock" | "payroll";

function Report({ title, columns, rows, footer, children }: { title: string; columns: Column<Row>[]; rows: Row[]; footer?: React.ReactNode; children?: React.ReactNode }) {
  const t = useAppStore((s) => s.t);
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[17px]">{title}</h2>
        <ExportMenu disabled={!rows.length} onExport={(f) => exportRows(title, columns, rows, f)} />
      </div>
      {children}
      <DataTable rows={rows} columns={columns} rowKey={(r) => JSON.stringify(r).slice(0, 120)} footer={footer} empty={t("table.noResults")} />
    </section>
  );
}

export function ReportsPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const isActive = useAppStore((s) => s.isActive);
  const [range, setRange] = useState({ from: `${todayIso().slice(0, 4)}-01-01`, to: todayIso() });
  const year0 = new Date().getFullYear();
  const [year, setYear] = useState(year0);
  const tabs: { id: Tab; label: string }[] = [
    { id: "revenue", label: t("reports.revenue") },
    { id: "products", label: t("reports.topProducts") },
    { id: "vat", label: t("reports.vat") },
    ...(isActive("invoice") ? [{ id: "receivables" as Tab, label: t("reports.receivables") }] : []),
    ...(isActive("stock") ? [{ id: "stock" as Tab, label: t("reports.stock") }] : []),
    ...(isActive("payroll") ? [{ id: "payroll" as Tab, label: t("reports.payroll") }] : []),
  ];
  const [tab, setTab] = useState<Tab>("revenue");
  const needsRange = ["revenue", "products", "vat"].includes(tab);
  const revenue = useRpc<Row[]>(tab === "revenue" ? "reports.revenue" : null, { ...range, group: "month" });
  const products = useRpc<Row[]>(tab === "products" ? "reports.topProducts" : null, { ...range, limit: 30 });
  const vat = useRpc<{ rows: Row[]; stampDuty: number }>(tab === "vat" ? "reports.vat" : null, range);
  const receivables = useRpc<Row[]>(tab === "receivables" ? "reports.receivables" : null);
  const stock = useRpc<Row[]>(tab === "stock" ? "reports.stockValuation" : null);
  const payroll = useRpc<Row[]>(tab === "payroll" ? "reports.payroll" : null, { year });
  const sum = (rows: Row[] | undefined | null, k: string) => (rows ?? []).reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const foot = (cells: (string | null)[]) => (
    <tr>
      {cells.map((c, i) => (
        <td key={i} className={`sv-num px-3 py-2 ${i ? "text-end" : ""}`}>
          {c}
        </td>
      ))}
    </tr>
  );

  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.finance")}
        title={t("nav.reports")}
        description={t("reports.description")}
        actions={
          needsRange ? (
            <DateRange from={range.from} to={range.to} onChange={(from, to) => from && to && setRange({ from, to })} />
          ) : tab === "payroll" ? (
            <Select className="w-auto" value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {[year0, year0 - 1, year0 - 2].map((y) => (
                <option key={y}>{y}</option>
              ))}
            </Select>
          ) : null
        }
      />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === "revenue" ? (
        <Report
          title={t("reports.revenue")}
          rows={(revenue.data ?? []).map((r) => ({ ...r, total: r.pos + r.invoice }))}
          columns={[
            { key: "period", label: t("reports.month") },
            ...(isActive("pos") ? [{ key: "pos", label: t("dashboard.posRevenue"), type: "money" as const }] : []),
            ...(isActive("invoice") ? [{ key: "invoice", label: t("dashboard.invoiceRevenue"), type: "money" as const }] : []),
            { key: "total", label: t("reports.totalHt"), type: "money" },
          ]}
          footer={foot([t("doc.total"), ...(isActive("pos") ? [money(sum(revenue.data, "pos"))] : []), ...(isActive("invoice") ? [money(sum(revenue.data, "invoice"))] : []), money(sum(revenue.data, "pos") + sum(revenue.data, "invoice"))])}
        >
          <div className="sv-panel p-5">
            <MoneyBarChart
              data={revenue.data ?? []}
              xKey="period"
              stacked
              series={[...(isActive("pos") ? [{ key: "pos", label: t("dashboard.posRevenue") }] : []), ...(isActive("invoice") ? [{ key: "invoice", label: t("dashboard.invoiceRevenue") }] : [])]}
            />
          </div>
        </Report>
      ) : null}
      {tab === "products" ? (
        <Report
          title={t("reports.topProducts")}
          rows={products.data ?? []}
          columns={[
            { key: "name", label: t("field.productId") },
            { key: "quantity", label: t("field.quantity"), type: "number" },
            { key: "revenue", label: t("reports.revenueHt"), type: "money" },
          ]}
        />
      ) : null}
      {tab === "vat" ? (
        <Report
          title={t("reports.vat")}
          rows={vat.data?.rows ?? []}
          columns={[
            { key: "rate", label: t("field.taxRate"), type: "percent" },
            { key: "origin", label: t("reports.origin"), render: (r) => t(`reports.origin.${r.origin}`), exportValue: (r) => t(`reports.origin.${r.origin}`) },
            { key: "base", label: t("reports.base"), type: "money" },
            { key: "tax", label: t("doc.tax"), type: "money" },
          ]}
          footer={foot([t("doc.total"), null, money(sum(vat.data?.rows, "base")), money(sum(vat.data?.rows, "tax"))])}
        >
          {vat.data?.stampDuty ? (
            <p className="text-[13px] text-muted">
              {t("reports.stampCollected")} <span className="sv-num text-ink">{money(vat.data.stampDuty)}</span>
            </p>
          ) : null}
        </Report>
      ) : null}
      {tab === "receivables" ? (
        <Report
          title={t("reports.receivables")}
          rows={receivables.data ?? []}
          columns={[
            { key: "customerName", label: t("field.customerId") },
            { key: "current", label: t("reports.notDue"), type: "money" },
            { key: "d30", label: "1–30 j", type: "money" },
            { key: "d60", label: "31–60 j", type: "money" },
            { key: "d90", label: "61–90 j", type: "money" },
            { key: "older", label: "> 90 j", type: "money" },
            { key: "total", label: t("doc.total"), type: "money" },
          ]}
          footer={foot([t("doc.total"), ...["current", "d30", "d60", "d90", "older", "total"].map((k) => money(sum(receivables.data, k)))])}
        />
      ) : null}
      {tab === "stock" ? (
        <Report
          title={t("reports.stock")}
          rows={stock.data ?? []}
          columns={[
            { key: "category", label: t("field.categoryId") },
            { key: "products", label: t("dashboard.products"), type: "integer" },
            { key: "quantity", label: t("field.quantity"), type: "number" },
            { key: "value", label: t("stock.value"), type: "money" },
          ]}
          footer={foot([t("doc.total"), null, null, money(sum(stock.data, "value"))])}
        />
      ) : null}
      {tab === "payroll" ? (
        <Report
          title={`${t("reports.payroll")} ${year}`}
          rows={payroll.data ?? []}
          columns={[
            { key: "period", label: t("payroll.period") },
            { key: "status", label: t("status.label"), type: "status" },
            { key: "headcount", label: t("dashboard.headcount"), type: "integer" },
            { key: "gross", label: t("payroll.gross"), type: "money" },
            { key: "employeeSocial", label: t("payroll.employeeSocial"), type: "money" },
            { key: "incomeTax", label: t("payroll.incomeTax"), type: "money" },
            { key: "net", label: t("payroll.net"), type: "money" },
            { key: "employerSocial", label: t("payroll.employerSocial"), type: "money" },
          ]}
          footer={foot([t("doc.total"), null, null, ...["gross", "employeeSocial", "incomeTax", "net", "employerSocial"].map((k) => money(sum(payroll.data, k)))])}
        />
      ) : null}
    </div>
  );
}
