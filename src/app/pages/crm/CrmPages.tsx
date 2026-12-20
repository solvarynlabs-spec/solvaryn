import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { CalendarDays, Check, List, Plus, Trophy, UserCheck, XCircle } from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useRpc } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { ErrorState } from "@/shared/ui/empty-state";
import { Badge, Stat, StatRow, Tabs } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/toast";
import { DataTable, StatusBadge } from "@/shared/data/DataTable";
import { MonthCalendar, monthRange } from "@/shared/data/MonthCalendar";
import { ResourceForm } from "@/shared/data/ResourceForm";
import { ResourcePage } from "@/shared/data/ResourcePage";
import { optionLabel } from "@/shared/data/resource-utils";

type Row = Record<string, any>;

export function PipelinePage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const date = useAppStore((s) => s.date);
  const can = useAppStore((s) => s.can);
  const { data, error, reload } = useRpc<{ stages: Row[]; opportunities: Row[]; closed: { won: number; lost: number; wonAmount: number } }>("crm.pipeline");
  const [editing, setEditing] = useState<{ id: string | null; stageId?: string } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [tab, setTab] = useState<"board" | "list">("board");
  const writable = can("crm.write");

  async function move(id: string, stageId: string) {
    const opp = data?.opportunities.find((o) => o.id === id);
    if (!opp || opp.stageId === stageId) return;
    if (await act(() => rpc("crm.opportunity.move", { id, stageId }))) void reload();
  }
  async function setStatus(id: string, status: "won" | "lost") {
    if (await act(() => rpc("crm.opportunity.setStatus", { id, status }), t(`crm.marked.${status}`))) void reload();
  }

  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  const weighted = (data?.opportunities ?? []).reduce((s, o) => s + Math.round(((o.amount ?? 0) * (data?.stages.find((st) => st.id === o.stageId)?.probability ?? 0)) / 100), 0);
  return (
    <div className="sv-fade flex h-full flex-col">
      <PageHeader
        kicker={t("nav.group.sales")}
        title={t("nav.pipeline")}
        description={t("crm.pipelineDescription")}
        actions={
          writable ? (
            <Button variant="primary" onClick={() => setEditing({ id: null })}>
              <Plus size={15} /> {t("res.opportunities.new")}
            </Button>
          ) : null
        }
      />
      <StatRow className="mb-4">
        <Stat label={t("crm.openCount")} value={data?.opportunities.length ?? 0} />
        <Stat label={t("crm.openAmount")} value={money((data?.opportunities ?? []).reduce((s, o) => s + (o.amount ?? 0), 0))} />
        <Stat label={t("dashboard.weightedPipeline")} value={money(weighted)} />
        <Stat label={t("crm.won")} value={money(data?.closed.wonAmount ?? 0)} hint={t("crm.wonLost", { won: data?.closed.won ?? 0, lost: data?.closed.lost ?? 0 })} tone="ok" />
      </StatRow>
      <Tabs
        tabs={[
          { id: "board", label: t("crm.board") },
          { id: "list", label: t("crm.allOpportunities") },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "list" ? (
        <ResourcePage resource="opportunities" title={t("crm.allOpportunities")} />
      ) : (
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
          {(data?.stages ?? []).map((stage) => {
            const items = (data?.opportunities ?? []).filter((o) => o.stageId === stage.id);
            const sum = items.reduce((s, o) => s + (o.amount ?? 0), 0);
            return (
              <section
                key={stage.id}
                onDragOver={(e) => {
                  if (!writable || !dragging) return;
                  e.preventDefault();
                  setOver(stage.id);
                }}
                onDragLeave={() => setOver((o) => (o === stage.id ? null : o))}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  if (dragging) void move(dragging, stage.id);
                  setDragging(null);
                }}
                className={cn("flex w-72 shrink-0 flex-col rounded-[var(--sv-radius)] border border-line bg-raised/40", over === stage.id && "border-accent bg-accent/5")}
              >
                <header className="flex items-center justify-between border-b border-line px-3 py-2">
                  <div>
                    <div className="text-[13px] font-semibold">{stage.name}</div>
                    <div className="text-[11px] text-faint">
                      {items.length} · {stage.probability} %
                    </div>
                  </div>
                  <span className="sv-num text-[12px] text-muted">{money(sum)}</span>
                </header>
                <div className="flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto p-2">
                  {items.map((o) => (
                    <article
                      key={o.id}
                      draggable={writable}
                      onDragStart={() => setDragging(o.id)}
                      onDragEnd={() => setDragging(null)}
                      onClick={() => setEditing({ id: o.id })}
                      className={cn("sv-panel cursor-pointer p-2.5 text-[13px] hover:border-accent", dragging === o.id && "opacity-50")}
                    >
                      <div className="font-medium">{o.title}</div>
                      {o.customerName ? <div className="text-[12px] text-muted">{o.customerName}</div> : null}
                      <div className="mt-2 flex items-center justify-between">
                        <span className="sv-num font-semibold">{money(o.amount ?? 0)}</span>
                        {o.expectedClose ? <span className={cn("text-[11px]", o.expectedClose < todayIso() ? "text-danger" : "text-faint")}>{date(o.expectedClose)}</span> : null}
                      </div>
                      {writable ? (
                        <div className="mt-2 flex gap-1 border-t border-line/60 pt-2" onClick={(e) => e.stopPropagation()}>
                          <Button size="sm" variant="ghost" className="text-ok" onClick={() => void setStatus(o.id, "won")}>
                            <Trophy size={13} /> {t("crm.markWon")}
                          </Button>
                          <Button size="sm" variant="ghost" className="text-danger" onClick={() => void setStatus(o.id, "lost")}>
                            <XCircle size={13} /> {t("crm.markLost")}
                          </Button>
                        </div>
                      ) : null}
                    </article>
                  ))}
                  {writable ? (
                    <button className="rounded-[var(--sv-radius)] border border-dashed border-line py-2 text-[12px] text-muted hover:border-accent hover:text-ink" onClick={() => setEditing({ id: null, stageId: stage.id })}>
                      + {t("common.add")}
                    </button>
                  ) : null}
                </div>
              </section>
            );
          })}
          {data && data.stages.length === 0 ? <p className="text-muted">{t("crm.noStages")}</p> : null}
        </div>
      )}
      <ResourceForm
        resource="opportunities"
        id={editing?.id ?? null}
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        onSaved={() => void reload()}
        defaults={editing?.stageId ? { stageId: editing.stageId } : undefined}
      />
    </div>
  );
}

export function LeadsPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  return (
    <ResourcePage
      resource="leads"
      kicker={t("nav.group.sales")}
      rowActions={(row, reload) =>
        can("crm.write") && row.status !== "converted" && row.status !== "lost" ? (
          <Button
            size="sm"
            variant="ghost"
            title={t("crm.convert")}
            onClick={async () => {
              if (!(await confirm({ title: t("crm.convertTitle"), body: t("crm.convertBody", { name: row.company || row.name }) }))) return;
              const r = await act(() => rpc<{ customerId: string; opportunityId: string | null }>("crm.lead.convert", { id: row.id, createOpportunity: true }));
              if (r) {
                toast.success(t("crm.converted"));
                reload();
                if (r.opportunityId) navigate("/crm/pipeline");
              }
            }}
          >
            <UserCheck size={14} /> {t("crm.convert")}
          </Button>
        ) : null
      }
    />
  );
}

export function ActivitiesPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const [editing, setEditing] = useState<{ id: string | null; date?: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const range = monthRange(month);
  const { data, reload } = useRpc<Row[]>(view === "calendar" ? "crm.calendar" : null, range, [reloadKey]);
  const toggle = async (row: Row) => {
    if (await act(() => rpc("crm.activity.toggle", { id: row.id, done: !row.done }))) {
      void reload();
      setReloadKey((k) => k + 1);
    }
  };
  const today = todayIso();
  return (
    <div className="sv-fade">
      <div className="mb-3 flex justify-end gap-1">
        <Button size="sm" variant={view === "calendar" ? "primary" : "secondary"} onClick={() => setView("calendar")}>
          <CalendarDays size={14} /> {t("calendar.view")}
        </Button>
        <Button size="sm" variant={view === "list" ? "primary" : "secondary"} onClick={() => setView("list")}>
          <List size={14} /> {t("calendar.listView")}
        </Button>
      </div>
      {view === "list" ? (
        <ResourcePage
          resource="activities"
          kicker={t("nav.group.sales")}
          reloadKey={reloadKey}
          rowActions={(row, rl) =>
            can("crm.write") ? (
              <Button
                size="sm"
                variant="ghost"
                title={row.done ? t("crm.reopen") : t("crm.markDone")}
                onClick={async () => {
                  if (await act(() => rpc("crm.activity.toggle", { id: row.id, done: !row.done }))) rl();
                }}
              >
                <Check size={14} className={row.done ? "text-ok" : ""} />
              </Button>
            ) : null
          }
        />
      ) : (
        <>
          <PageHeader
            kicker={t("nav.group.sales")}
            title={t("res.activities.title")}
            description={t("res.activities.description")}
            actions={
              can("crm.write") ? (
                <Button variant="primary" onClick={() => setEditing({ id: null })}>
                  <Plus size={15} /> {t("res.activities.new")}
                </Button>
              ) : null
            }
          />
          <MonthCalendar
            month={month}
            onMonth={setMonth}
            onDayClick={can("crm.write") ? (iso) => setEditing({ id: null, date: iso }) : undefined}
            renderDay={(iso) =>
              (data ?? [])
                .filter((a) => a.date === iso)
                .map((a) => (
                  <div
                    key={a.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditing({ id: a.id });
                    }}
                    className={cn(
                      "group flex items-center gap-1 truncate rounded px-1 py-0.5 text-[11px]",
                      a.done ? "bg-ok/10 text-ok line-through" : a.date < today ? "bg-danger/10 text-danger" : "bg-accent/10 text-ink",
                    )}
                    title={`${optionLabel("kind", a.kind)} — ${a.subject}${a.customerName ? ` (${a.customerName})` : ""}`}
                  >
                    {can("crm.write") ? (
                      <input
                        type="checkbox"
                        checked={Boolean(a.done)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => void toggle(a)}
                        className="h-3 w-3 shrink-0 accent-[var(--sv-accent)]"
                        aria-label={t("crm.markDone")}
                      />
                    ) : null}
                    <span className="truncate">{a.subject}</span>
                  </div>
                ))
            }
          />
        </>
      )}
      <ResourceForm
        resource="activities"
        id={editing?.id ?? null}
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        onSaved={() => {
          void reload();
          setReloadKey((k) => k + 1);
        }}
        defaults={editing?.date ? { dueDate: editing.date } : undefined}
      />
    </div>
  );
}

export function CustomersPage() {
  const t = useAppStore((s) => s.t);
  const [overview, setOverview] = useState<string | null>(null);
  return (
    <>
      <ResourcePage
        resource="customers"
        kicker={t("nav.group.sales")}
        rowActions={(row) => (
          <Button size="sm" variant="ghost" onClick={() => setOverview(row.id)}>
            {t("customers.overview")}
          </Button>
        )}
      />
      <CustomerOverview id={overview} onClose={() => setOverview(null)} />
    </>
  );
}

function CustomerOverview({ id, onClose }: { id: string | null; onClose: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const can = useAppStore((s) => s.can);
  const isActive = useAppStore((s) => s.isActive);
  const navigate = useNavigate();
  const { data } = useRpc<Row>(id ? "customers.overview" : null, { id });
  const c = data?.customer;
  const balance = ((data?.invoices ?? []) as Row[]).filter((i) => i.kind === "invoice" && ["issued", "partial"].includes(i.status)).reduce((s, i) => s + i.total - i.paid, 0);
  return (
    <Dialog
      open={Boolean(id)}
      onClose={onClose}
      size="lg"
      title={c?.name ?? t("common.loading")}
      description={c ? [c.code, c.city, c.phone, c.email].filter(Boolean).join(" · ") : undefined}
      footer={
        c && isActive("invoice") && can("invoice.write") ? (
          <Button variant="primary" onClick={() => navigate(`/invoices/new?kind=invoice&customerId=${c.id}`)}>
            <Plus size={15} /> {t("invoice.new.invoice")}
          </Button>
        ) : null
      }
    >
      {data ? (
        <div className="space-y-4">
          <StatRow>
            {data.invoices ? <Stat label={t("dashboard.receivable")} value={money(balance)} tone={balance > 0 ? "danger" : undefined} /> : null}
            {data.sales ? <Stat label={t("customers.posPurchases")} value={money(data.sales.total)} hint={t("dashboard.ticketCount", { n: data.sales.count })} /> : null}
            {data.opportunities ? <Stat label={t("crm.openCount")} value={(data.opportunities as Row[]).filter((o) => o.status === "open").length} /> : null}
          </StatRow>
          {data.invoices ? (
            <section>
              <h3 className="mb-2 text-[14px] font-semibold">{t("customers.documents")}</h3>
              <DataTable
                dense
                rows={data.invoices}
                onRowClick={(r) => navigate(`/invoices/${r.id}`)}
                empty={t("table.noResults")}
                columns={[
                  { key: "kind", label: t("field.kind"), render: (r) => t(`invoice.kind.${r.kind}`) },
                  { key: "number", label: t("field.number"), render: (r) => r.number ?? t("invoice.draftNumber") },
                  { key: "date", label: t("field.date"), type: "date" },
                  { key: "status", label: t("status.label"), type: "status" },
                  { key: "total", label: t("doc.total"), type: "money" },
                ]}
              />
            </section>
          ) : null}
          {data.activities ? (
            <section>
              <h3 className="mb-2 text-[14px] font-semibold">{t("nav.activities")}</h3>
              {(data.activities as Row[]).length === 0 ? <p className="text-muted">{t("table.noResults")}</p> : null}
              <ul className="space-y-1">
                {(data.activities as Row[]).map((a) => (
                  <li key={a.id} className="flex items-center gap-2 text-[13px]">
                    <Badge tone={a.done ? "ok" : "neutral"}>{optionLabel("kind", a.kind)}</Badge>
                    <span className={a.done ? "text-muted line-through" : ""}>{a.subject}</span>
                    <span className="ms-auto text-faint">{useAppStore.getState().date(a.dueDate)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {data.opportunities && (data.opportunities as Row[]).length ? (
            <section>
              <h3 className="mb-2 text-[14px] font-semibold">{t("nav.pipeline")}</h3>
              <ul className="space-y-1">
                {(data.opportunities as Row[]).map((o) => (
                  <li key={o.id} className="flex items-center gap-2 text-[13px]">
                    <StatusBadge status={o.status} />
                    <span>{o.title}</span>
                    <span className="sv-num ms-auto">{money(o.amount ?? 0)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : (
        <p className="py-8 text-center text-muted">{t("common.loading")}</p>
      )}
    </Dialog>
  );
}
