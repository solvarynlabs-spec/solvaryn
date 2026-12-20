import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Building2, CalendarRange, CircleAlert, Contact, FileText, Landmark, Package, ShoppingCart, Users, Wallet } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { ErrorState } from "@/shared/ui/empty-state";
import { PageHeader } from "@/shared/ui/page-header";
import { Skeleton } from "@/shared/ui/skeleton";
import { Stat, StatRow } from "@/shared/ui/misc";
import { MoneyBarChart } from "@/shared/data/charts";
import { errorMessage } from "@/lib/hooks";
import { HealthPanel, type HealthSummary } from "./health/HealthDashboard";
import { BriefcaseMedical, FlaskConical, PawPrint, Smile, UserRound } from "lucide-react";

/** First steps shown on an empty company, each only if its module is active. */
const START_STEPS = [
  { path: "/settings", label: "dashboard.start.company", icon: Building2, module: "core", permission: "settings.write" },
  { path: "/products", label: "dashboard.start.products", icon: Package, module: "catalog", permission: "catalog.write" },
  { path: "/customers", label: "dashboard.start.customers", icon: Contact, module: "invoice", permission: "customers.write" },
  { path: "/hr/employees", label: "dashboard.start.employees", icon: Users, module: "hr", permission: "hr.write" },
  { path: "/finance/accounts", label: "dashboard.start.accounts", icon: Wallet, module: "finance", permission: "finance.write" },
  { path: "/care/practitioners", label: "dashboard.start.practitioners", icon: BriefcaseMedical, module: "care", permission: "settings.write" },
  { path: "/care/patients", label: "dashboard.start.patients", icon: UserRound, module: "care", permission: "care.write" },
  { path: "/dental/acts", label: "dashboard.start.dentalActs", icon: Smile, module: "dental", permission: "dental.write" },
  { path: "/lab/tests", label: "dashboard.start.labTests", icon: FlaskConical, module: "lab", permission: "lab.write" },
  { path: "/vet/animals", label: "dashboard.start.animals", icon: PawPrint, module: "vet", permission: "vet.write" },
] as const;

interface Summary {
  pos?: { today: number; todayCount: number; month: number; openSessions: number };
  invoice?: { receivable: number; overdue: number; overdueCount: number; monthInvoiced: number; openQuotes: number };
  stock?: { value: number; low: number; products: number };
  lowStock?: { id: string; name: string; minStock: number; qty: number }[];
  crm?: { weighted: number; open: number; leads: number; dueActivities: number };
  hr?: { headcount: number; pendingLeaves: number; onLeave: number };
  finance?: { cash: number; monthIncome: number; monthExpense: number };
  payroll?: { period: string; status: string; totalNet: number; totalEmployerCost: number } | null;
  revenue30?: { date: string; pos: number; invoice: number }[];
}

export function DashboardPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const num = useAppStore((s) => s.num);
  const date = useAppStore((s) => s.date);
  const user = useAppStore((s) => s.boot?.session?.user);
  const company = useAppStore((s) => s.boot?.company);
  const can = useAppStore((s) => s.can);
  const isActive = useAppStore((s) => s.isActive);
  const { data, error, loading, reload } = useRpc<Summary>("dashboard.summary");
  const healthActive = isActive("care") || isActive("pharmacy") || isActive("vet");
  const { data: health } = useRpc<HealthSummary>(healthActive ? "health.summary" : null);

  const totalRevenue = (data?.revenue30 ?? []).reduce((s, d) => s + d.pos + d.invoice, 0);
  const isEmpty = data && !totalRevenue && !data.stock?.products && !data.hr?.headcount && !data.invoice?.receivable && !health?.care?.patients && !health?.vet?.animals;
  const series = [
    ...(isActive("pos") ? [{ key: "pos", label: t("dashboard.posRevenue") }] : []),
    ...(isActive("invoice") ? [{ key: "invoice", label: t("dashboard.invoiceRevenue") }] : []),
  ];

  return (
    <div className="sv-fade space-y-5">
      <PageHeader kicker={company?.name} title={t("dashboard.greeting", { name: user?.displayName.split(" ")[0] ?? "" })} description={t("dashboard.subtitle", { date: date(new Date().toISOString()) })} />
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} action={<Button onClick={() => void reload()}>{t("common.retry")}</Button>} /> : null}
      {loading && !data ? (
        <div className="space-y-4">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      ) : null}
      {data ? (
        <>
          {isEmpty ? (
            <section className="sv-panel px-5 py-4">
              <p className="font-medium">{t("dashboard.startTitle")}</p>
              <p className="mb-3 text-[13px] text-muted">{t("dashboard.startBody")}</p>
              <div className="flex flex-wrap gap-2">
                {START_STEPS.filter((s) => isActive(s.module) && can(s.permission)).map((s) => (
                  <Link key={s.path} to={s.path}>
                    <Button size="sm">
                      <s.icon size={14} /> {t(s.label)}
                    </Button>
                  </Link>
                ))}
              </div>
            </section>
          ) : null}
          {health ? <HealthPanel data={health} /> : null}
          <StatRow>
            {data.pos ? <Stat icon={<ShoppingCart size={16} />} label={t("dashboard.salesToday")} value={money(data.pos.today)} hint={t("dashboard.ticketCount", { n: data.pos.todayCount })} /> : null}
            {data.pos ? <Stat icon={<CalendarRange size={16} />} label={t("dashboard.salesMonth")} value={money(data.pos.month)} hint={t("dashboard.openSessions", { n: data.pos.openSessions })} /> : null}
            {data.invoice ? <Stat icon={<FileText size={16} />} label={t("dashboard.receivable")} value={money(data.invoice.receivable)} hint={t("dashboard.invoicedMonth", { amount: money(data.invoice.monthInvoiced) })} /> : null}
            {data.invoice ? <Stat icon={<CircleAlert size={16} />} label={t("dashboard.overdue")} value={money(data.invoice.overdue)} tone={data.invoice.overdue > 0 ? "danger" : undefined} hint={t("dashboard.overdueCount", { n: data.invoice.overdueCount })} /> : null}
            {data.finance ? <Stat icon={<Landmark size={16} />} label={t("dashboard.cash")} value={money(data.finance.cash)} hint={`${t("dashboard.monthNet")} ${money(data.finance.monthIncome - data.finance.monthExpense)}`} /> : null}
            {data.stock && !data.pos ? <Stat icon={<Package size={16} />} label={t("dashboard.stockValue")} value={money(data.stock.value)} hint={t("dashboard.productCount", { n: data.stock.products })} /> : null}
            {data.hr && !data.invoice ? <Stat icon={<Users size={16} />} label={t("dashboard.headcount")} value={num(data.hr.headcount, 0)} hint={t("dashboard.onLeave", { n: data.hr.onLeave })} /> : null}
          </StatRow>

          <div className="grid gap-5 xl:grid-cols-[2fr_1fr]">
            {data.revenue30 && series.length ? (
              <section className="sv-panel p-5">
                <div className="mb-3 flex items-baseline justify-between">
                  <h2 className="text-[15px]">{t("dashboard.revenue30")}</h2>
                  <span className="sv-num text-[13px] text-muted">{money(totalRevenue)}</span>
                </div>
                <MoneyBarChart data={data.revenue30} xKey="date" series={series} stacked formatX={(v) => date(v).slice(0, 5)} />
              </section>
            ) : null}
            <section className="sv-panel divide-y divide-line">
              <h2 className="px-5 py-3 text-[15px]">{t("dashboard.attention")}</h2>
              <Attention data={data} />
            </section>
          </div>

          <div className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
            {data.stock ? (
              <Card title={t("dashboard.stock")} link="/stock">
                <Line label={t("dashboard.stockValue")} value={money(data.stock.value)} />
                <Line label={t("dashboard.products")} value={num(data.stock.products, 0)} />
                <Line label={t("dashboard.lowStock")} value={num(data.stock.low, 0)} warn={data.stock.low > 0} />
                {(data.lowStock ?? []).map((p) => (
                  <Line key={p.id} label={p.name} value={`${num(p.qty, 0)} / ${num(p.minStock, 0)}`} warn small />
                ))}
              </Card>
            ) : null}
            {data.crm ? (
              <Card title={t("dashboard.crm")} link="/crm/pipeline">
                <Line label={t("dashboard.weightedPipeline")} value={money(data.crm.weighted)} />
                <Line label={t("dashboard.openOpportunities")} value={num(data.crm.open, 0)} />
                <Line label={t("dashboard.activeLeads")} value={num(data.crm.leads, 0)} />
                <Line label={t("dashboard.dueActivities")} value={num(data.crm.dueActivities, 0)} warn={data.crm.dueActivities > 0} />
              </Card>
            ) : null}
            {data.hr ? (
              <Card title={t("dashboard.hr")} link="/hr/employees">
                <Line label={t("dashboard.headcount")} value={num(data.hr.headcount, 0)} />
                <Line label={t("dashboard.onLeaveToday")} value={num(data.hr.onLeave, 0)} />
                <Line label={t("dashboard.pendingLeaves")} value={num(data.hr.pendingLeaves, 0)} warn={data.hr.pendingLeaves > 0} />
              </Card>
            ) : null}
            {data.finance ? (
              <Card title={t("dashboard.finance")} link="/finance">
                <Line label={t("dashboard.cash")} value={money(data.finance.cash)} />
                <Line label={t("dashboard.monthIncome")} value={money(data.finance.monthIncome)} />
                <Line label={t("dashboard.monthExpense")} value={money(data.finance.monthExpense)} />
              </Card>
            ) : null}
            {data.payroll !== undefined ? (
              <Card title={t("dashboard.payroll")} link="/payroll">
                {data.payroll ? (
                  <>
                    <Line label={t("payroll.period")} value={data.payroll.period} />
                    <Line label={t("status.label")} value={t(`status.${data.payroll.status}`)} />
                    <Line label={t("payroll.totalNet")} value={money(data.payroll.totalNet)} />
                    <Line label={t("payroll.employerCost")} value={money(data.payroll.totalEmployerCost)} />
                  </>
                ) : (
                  <p className="px-5 py-3 text-muted">{t("payroll.none")}</p>
                )}
              </Card>
            ) : null}
            {data.invoice ? (
              <Card title={t("dashboard.invoicing")} link="/invoices">
                <Line label={t("dashboard.invoicedMonthLabel")} value={money(data.invoice.monthInvoiced)} />
                <Line label={t("dashboard.receivable")} value={money(data.invoice.receivable)} />
                <Line label={t("dashboard.openQuotes")} value={num(data.invoice.openQuotes, 0)} />
              </Card>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

function Attention({ data }: { data: Summary }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const items: { text: string; to: string }[] = [];
  if (data.invoice?.overdueCount) items.push({ text: t("dashboard.attn.overdue", { n: data.invoice.overdueCount, amount: money(data.invoice.overdue) }), to: "/invoices" });
  if (data.stock?.low) items.push({ text: t("dashboard.attn.lowStock", { n: data.stock.low }), to: "/stock" });
  if (data.hr?.pendingLeaves) items.push({ text: t("dashboard.attn.leaves", { n: data.hr.pendingLeaves }), to: "/hr/leaves" });
  if (data.crm?.dueActivities) items.push({ text: t("dashboard.attn.activities", { n: data.crm.dueActivities }), to: "/crm/activities" });
  if (data.pos?.openSessions) items.push({ text: t("dashboard.attn.sessions", { n: data.pos.openSessions }), to: "/pos/sessions" });
  if (!items.length) return <p className="px-5 py-6 text-muted">{t("dashboard.allClear")}</p>;
  return (
    <>
      {items.map((i) => (
        <Link key={i.to} to={i.to} className="flex items-center gap-3 px-5 py-3 hover:bg-raised/50">
          <AlertTriangle size={16} className="shrink-0 text-warn" />
          <span className="flex-1 text-[13px]">{i.text}</span>
          <ArrowRight size={14} className="sv-flip text-faint" />
        </Link>
      ))}
    </>
  );
}

function Card({ title, link, children }: { title: string; link: string; children: React.ReactNode }) {
  const t = useAppStore((s) => s.t);
  return (
    <section className="sv-panel">
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="text-[15px]">{title}</h2>
        <Link to={link} className="text-[12px] text-accent hover:underline">
          {t("common.open")}
        </Link>
      </div>
      <div className="py-1">{children}</div>
    </section>
  );
}

function Line({ label, value, warn, small }: { label: string; value: string; warn?: boolean; small?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-3 px-5 ${small ? "py-1 text-[12px] text-muted" : "py-2"}`}>
      <span className="truncate">{label}</span>
      <span className={`sv-num shrink-0 ${warn ? "text-warn" : ""}`}>{value}</span>
    </div>
  );
}
