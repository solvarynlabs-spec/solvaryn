import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, History, Plus, XCircle } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, useRpc, errorMessage } from "@/lib/hooks";
import { todayIso } from "@shared/calc";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { ErrorState } from "@/shared/ui/empty-state";
import { Checkbox, Field, Input, Select, Textarea } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { Badge, Stat, StatRow } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/toast";
import { DataTable, StatusBadge, type Column } from "@/shared/data/DataTable";
import { ListPage } from "@/shared/data/ListPage";
import { ResourcePage } from "@/shared/data/ResourcePage";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";

type Row = Record<string, any>;

function useOptions(resource: string) {
  return useRpc<{ id: string; label: string }[]>("resource.options", { resource, limit: 500 }).data ?? [];
}

export function ProductsPage() {
  const t = useAppStore((s) => s.t);
  const isActive = useAppStore((s) => s.isActive);
  const [history, setHistory] = useState<Row | null>(null);
  return (
    <>
      <ResourcePage
        resource="products"
        kicker={t("nav.group.operations")}
        rowActions={
          isActive("stock")
            ? (row) =>
                row.trackStock ? (
                  <Button size="sm" variant="ghost" onClick={() => setHistory(row)} title={t("stock.history")} aria-label={t("stock.history")}>
                    <History size={14} />
                  </Button>
                ) : null
            : undefined
        }
      />
      <ProductHistoryDialog product={history} onClose={() => setHistory(null)} />
    </>
  );
}

function ProductHistoryDialog({ product, onClose }: { product: Row | null; onClose: () => void }) {
  const t = useAppStore((s) => s.t);
  const num = useAppStore((s) => s.num);
  const { data } = useRpc<{ levels: Row[]; moves: Row[] }>(product ? "stock.productHistory" : null, { productId: product?.id });
  return (
    <Dialog open={Boolean(product)} onClose={onClose} size="lg" title={`${t("stock.history")} — ${product?.name ?? ""}`}>
      {data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {data.levels.map((l) => (
              <div key={l.warehouseName} className="sv-panel px-4 py-2">
                <div className="text-[11px] text-faint">{l.warehouseName}</div>
                <div className="sv-num text-[18px] font-semibold">{num(l.quantity, Number.isInteger(l.quantity) ? 0 : 3)}</div>
              </div>
            ))}
          </div>
          <DataTable
            dense
            rows={data.moves}
            empty={t("stock.noMoves")}
            columns={[
              { key: "date", label: t("field.date"), type: "date" },
              { key: "reference", label: t("field.reference") },
              { key: "kind", label: t("field.kind"), render: (r) => t(`opt.moveKind.${r.kind}`) },
              { key: "source", label: t("stock.source"), render: (r) => t(`opt.moveSource.${r.source}`) },
              { key: "quantity", label: t("field.quantity"), type: "number" },
              { key: "note", label: t("field.notes") },
            ]}
          />
        </div>
      ) : (
        <p className="py-8 text-center text-muted">{t("common.loading")}</p>
      )}
    </Dialog>
  );
}

export function StockLevelsPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const num = useAppStore((s) => s.num);
  const can = useAppStore((s) => s.can);
  const warehouses = useOptions("warehouses");
  const [warehouseId, setWarehouseId] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [move, setMove] = useState(false);
  const [history, setHistory] = useState<Row | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const columns: Column<Row>[] = [
    { key: "sku", label: t("field.sku") },
    { key: "name", label: t("field.name") },
    { key: "unit", label: t("field.unit"), render: (r) => t(`opt.unit.${r.unit}`) },
    {
      key: "quantity",
      label: t("field.quantity"),
      type: "number",
      render: (r) => <span className={r.low ? "font-semibold text-warn" : r.quantity < 0 ? "text-danger" : ""}>{num(r.quantity, Number.isInteger(r.quantity) ? 0 : 3)}</span>,
    },
    { key: "minStock", label: t("field.minStock"), type: "number" },
    { key: "cost", label: t("stock.avgCost"), type: "money" },
    { key: "value", label: t("stock.value"), type: "money" },
    { key: "low", label: t("stock.alert"), render: (r) => (r.low ? <Badge tone="warn">{t("stock.low")}</Badge> : null), exportValue: (r) => (r.low ? t("stock.low") : "") },
  ];
  return (
    <>
      <ListPage<Row>
        method="stock.levels"
        title={t("nav.stockLevels")}
        kicker={t("nav.group.operations")}
        description={t("stock.levelsDescription")}
        columns={columns}
        withDates={false}
        extraParams={{ warehouseId, lowOnly }}
        reloadKey={reloadKey}
        onRowClick={setHistory}
        summary={(d) => (
          <span className="text-[13px] text-muted">
            {t("stock.totalValue")} <span className="sv-num font-semibold text-ink">{money(d.totalValue ?? 0)}</span>
          </span>
        )}
        headerActions={
          can("stock.write") ? (
            <Button variant="primary" onClick={() => setMove(true)}>
              <Plus size={15} /> {t("stock.newMove")}
            </Button>
          ) : null
        }
        filters={
          <>
            <Select className="w-auto" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} aria-label={t("field.warehouseId")}>
              <option value="">{t("stock.allWarehouses")}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.label}
                </option>
              ))}
            </Select>
            <Checkbox label={t("stock.lowOnly")} checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          </>
        }
      />
      <MoveDialog open={move} onClose={() => setMove(false)} onSaved={() => setReloadKey((k) => k + 1)} />
      <ProductHistoryDialog product={history} onClose={() => setHistory(null)} />
    </>
  );
}

export function StockMovesPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const [kind, setKind] = useState("");
  const [move, setMove] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const columns: Column<Row>[] = [
    { key: "date", label: t("field.date"), type: "date" },
    { key: "reference", label: t("field.reference") },
    { key: "kind", label: t("field.kind"), render: (r) => <Badge tone={r.kind === "in" ? "ok" : r.kind === "out" ? "danger" : "neutral"}>{t(`opt.moveKind.${r.kind}`)}</Badge>, exportValue: (r) => t(`opt.moveKind.${r.kind}`) },
    { key: "productName", label: t("field.productId") },
    { key: "warehouseName", label: t("field.warehouseId"), render: (r) => (r.toWarehouseName ? `${r.warehouseName} → ${r.toWarehouseName}` : r.warehouseName) },
    { key: "quantity", label: t("field.quantity"), type: "number" },
    { key: "unitCost", label: t("field.unitCost"), type: "money" },
    { key: "source", label: t("stock.source"), render: (r) => t(`opt.moveSource.${r.source}`), exportValue: (r) => t(`opt.moveSource.${r.source}`) },
    { key: "supplierName", label: t("field.supplierId") },
    { key: "note", label: t("field.notes") },
  ];
  return (
    <>
      <ListPage<Row>
        method="stock.moves.list"
        title={t("nav.stockMoves")}
        kicker={t("nav.group.operations")}
        description={t("stock.movesDescription")}
        columns={columns}
        extraParams={{ kind }}
        reloadKey={reloadKey}
        headerActions={
          can("stock.write") ? (
            <Button variant="primary" onClick={() => setMove(true)}>
              <Plus size={15} /> {t("stock.newMove")}
            </Button>
          ) : null
        }
        filters={
          <Select className="w-auto" value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t("field.kind")}>
            <option value="">{t("field.kind")} : {t("common.all")}</option>
            {["in", "out", "transfer", "adjustment"].map((k) => (
              <option key={k} value={k}>
                {t(`opt.moveKind.${k}`)}
              </option>
            ))}
          </Select>
        }
      />
      <MoveDialog open={move} onClose={() => setMove(false)} onSaved={() => setReloadKey((k) => k + 1)} />
    </>
  );
}

function MoveDialog({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const t = useAppStore((s) => s.t);
  const products = useOptions("products");
  const warehouses = useOptions("warehouses");
  const suppliers = useOptions("suppliers");
  const [form, setForm] = useState({ kind: "in", date: todayIso(), productId: "", warehouseId: "", toWarehouseId: "", quantity: "", supplierId: "", note: "" });
  const [cost, setCost] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setForm((f) => ({ ...f, date: todayIso(), productId: "", quantity: "", note: "", warehouseId: f.warehouseId || warehouses[0]?.id || "" }));
      setCost(null);
    }
  }, [open, warehouses]);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const qty = Number(form.quantity.replace(",", "."));
  const valid = form.productId && form.warehouseId && Number.isFinite(qty) && qty !== 0 && (form.kind === "adjustment" || qty > 0) && (form.kind !== "transfer" || (form.toWarehouseId && form.toWarehouseId !== form.warehouseId));
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("stock.newMove")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!valid}
            onClick={async () => {
              setBusy(true);
              const ok = await act(
                () =>
                  rpc("stock.moves.create", {
                    kind: form.kind,
                    date: form.date,
                    productId: form.productId,
                    warehouseId: form.warehouseId,
                    toWarehouseId: form.kind === "transfer" ? form.toWarehouseId : null,
                    quantity: qty,
                    unitCost: form.kind === "in" ? cost : null,
                    supplierId: form.kind === "in" ? form.supplierId || null : null,
                    note: form.note || null,
                  }),
                t("common.saved"),
              );
              setBusy(false);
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
      <div className="grid gap-3 md:grid-cols-2">
        <Field label={t("field.kind")} required>
          <Select value={form.kind} onChange={set("kind")}>
            {["in", "out", "transfer", "adjustment"].map((k) => (
              <option key={k} value={k}>
                {t(`opt.moveKind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("field.date")} required>
          <Input type="date" value={form.date} onChange={set("date")} />
        </Field>
        <Field label={t("field.productId")} required className="md:col-span-2">
          <Select value={form.productId} onChange={set("productId")}>
            <option value="">{t("common.choose")}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={form.kind === "transfer" ? t("stock.fromWarehouse") : t("field.warehouseId")} required>
          <Select value={form.warehouseId} onChange={set("warehouseId")}>
            <option value="">{t("common.choose")}</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </Select>
        </Field>
        {form.kind === "transfer" ? (
          <Field label={t("stock.toWarehouse")} required>
            <Select value={form.toWarehouseId} onChange={set("toWarehouseId")}>
              <option value="">{t("common.choose")}</option>
              {warehouses
                .filter((w) => w.id !== form.warehouseId)
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
            </Select>
          </Field>
        ) : null}
        <Field label={t("field.quantity")} required hint={form.kind === "adjustment" ? t("stock.adjustmentHint") : undefined}>
          <Input inputMode="decimal" className="sv-num text-end" value={form.quantity} onChange={set("quantity")} />
        </Field>
        {form.kind === "in" ? (
          <>
            <Field label={t("field.unitCost")} hint={t("stock.costHint")}>
              <MoneyInput value={cost} onChange={setCost} />
            </Field>
            <Field label={t("field.supplierId")}>
              <Select value={form.supplierId} onChange={set("supplierId")}>
                <option value="">—</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        ) : null}
        <Field label={t("field.notes")} className="md:col-span-2">
          <Textarea value={form.note} onChange={set("note")} maxLength={500} />
        </Field>
      </div>
    </Dialog>
  );
}

export function InventoriesPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const { data, error, reload } = useRpc<Row[]>("stock.inventories.list", { status });
  const [creating, setCreating] = useState(false);
  const columns: Column<Row>[] = [
    { key: "reference", label: t("field.reference") },
    { key: "date", label: t("field.date"), type: "date" },
    { key: "warehouseName", label: t("field.warehouseId") },
    { key: "status", label: t("status.label"), type: "status" },
    { key: "countedCount", label: t("stock.progress"), render: (r) => `${r.countedCount} / ${r.lineCount}` },
    { key: "diffCount", label: t("stock.differences"), type: "integer" },
  ];
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.operations")}
        title={t("nav.inventories")}
        description={t("stock.inventoriesDescription")}
        actions={
          <>
            <ExportMenu disabled={!data?.length} onExport={(f) => exportRows(t("nav.inventories"), columns, data ?? [], f)} />
            {can("stock.write") ? (
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus size={15} /> {t("stock.newInventory")}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-3">
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("status.label")}>
          <option value="">{t("status.label")} : {t("common.all")}</option>
          {["draft", "validated", "cancelled"].map((s) => (
            <option key={s} value={s}>
              {t(`status.${s}`)}
            </option>
          ))}
        </Select>
      </div>
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : <DataTable columns={columns} rows={data ?? []} onRowClick={(r) => navigate(`/stock/inventories/${r.id}`)} empty={t("stock.noInventories")} />}
      <NewInventoryDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          void reload();
          navigate(`/stock/inventories/${id}`);
        }}
      />
    </div>
  );
}

function NewInventoryDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useAppStore((s) => s.t);
  const warehouses = useOptions("warehouses");
  const categories = useOptions("categories");
  const [form, setForm] = useState({ warehouseId: "", categoryId: "", date: todayIso(), note: "" });
  useEffect(() => {
    if (open) setForm({ warehouseId: warehouses[0]?.id ?? "", categoryId: "", date: todayIso(), note: "" });
  }, [open, warehouses]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t("stock.newInventory")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!form.warehouseId}
            onClick={async () => {
              const r = await act(() => rpc<{ id: string }>("stock.inventories.create", { ...form, categoryId: form.categoryId || null, note: form.note || null }));
              if (r) {
                onClose();
                onCreated(r.id);
              }
            }}
          >
            {t("common.create")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("field.warehouseId")} required>
          <Select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("field.categoryId")} hint={t("stock.categoryHint")}>
          <Select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
            <option value="">{t("common.all")}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("field.date")} required>
          <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </Field>
        <Field label={t("field.notes")}>
          <Textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Field>
      </div>
    </Dialog>
  );
}

export function InventoryDetailPage() {
  const { id } = useParams();
  const t = useAppStore((s) => s.t);
  const num = useAppStore((s) => s.num);
  const money = useAppStore((s) => s.money);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const { data, error, reload } = useRpc<{ header: Row; lines: Row[] }>("stock.inventories.get", { id });
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (data) setCounts(Object.fromEntries(data.lines.map((l) => [l.id, l.counted === null ? "" : String(l.counted)])));
  }, [data]);
  const draft = data?.header.status === "draft";
  const editable = draft && can("stock.write");
  const dirty = useMemo(() => (data ? data.lines.some((l) => (l.counted === null ? "" : String(l.counted)) !== (counts[l.id] ?? "")) : false), [data, counts]);
  const lines = (data?.lines ?? []).filter((l) => !filter || `${l.name} ${l.sku ?? ""} ${l.barcode ?? ""}`.toLowerCase().includes(filter.toLowerCase()));
  const valueDiff = (data?.lines ?? []).reduce((s, l) => {
    const c = counts[l.id];
    if (c === undefined || c === "") return s;
    return s + Math.round((Number(c.replace(",", ".")) - l.expected) * l.cost);
  }, 0);

  async function save(): Promise<boolean> {
    if (!data) return false;
    setSaving(true);
    const payload = data.lines.map((l) => {
      const c = counts[l.id];
      return { lineId: l.id, counted: c === undefined || c.trim() === "" ? null : Math.max(0, Number(c.replace(",", "."))) };
    });
    const ok = await act(() => rpc("stock.inventories.count", { inventoryId: data.header.id, counts: payload }), t("common.saved"));
    setSaving(false);
    if (ok) void reload();
    return Boolean(ok);
  }

  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />;
  if (!data) return <p className="py-10 text-center text-muted">{t("common.loading")}</p>;
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={`${t("nav.inventories")} · ${data.header.warehouseName}`}
        title={data.header.reference}
        actions={
          <>
            <Button onClick={() => navigate("/stock/inventories")}>
              <ArrowLeft size={15} className="sv-flip" /> {t("common.back")}
            </Button>
            {editable ? (
              <>
                <Button
                  variant="danger"
                  onClick={async () => {
                    if (await confirm({ title: t("stock.cancelInventory"), body: t("stock.cancelInventoryBody"), danger: true })) {
                      if (await act(() => rpc("stock.inventories.cancel", { id: data.header.id }))) void reload();
                    }
                  }}
                >
                  <XCircle size={15} /> {t("common.cancelAction")}
                </Button>
                <Button loading={saving} disabled={!dirty} onClick={() => void save()}>
                  {t("common.save")}
                </Button>
                {can("stock.validate") ? (
                  <Button
                    variant="primary"
                    onClick={async () => {
                      if (dirty && !(await save())) return;
                      if (!(await confirm({ title: t("stock.validateInventory"), body: t("stock.validateInventoryBody") }))) return;
                      const r = await act(() => rpc<{ adjustments: number }>("stock.inventories.validate", { id: data.header.id }));
                      if (r) {
                        toast.success(t("stock.validated", { n: r.adjustments }));
                        void reload();
                      }
                    }}
                  >
                    <CheckCircle2 size={15} /> {t("common.validate")}
                  </Button>
                ) : null}
              </>
            ) : null}
          </>
        }
      />
      <StatRow className="mb-4">
        <Stat label={t("status.label")} value={<StatusBadge status={data.header.status} />} />
        <Stat label={t("stock.progress")} value={`${Object.values(counts).filter((c) => c !== "").length} / ${data.lines.length}`} />
        <Stat label={t("stock.valueDifference")} value={money(valueDiff)} tone={valueDiff < 0 ? "danger" : valueDiff > 0 ? "ok" : undefined} />
      </StatRow>
      <div className="mb-3 w-72">
        <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={t("common.searchHint")} aria-label={t("common.search")} />
      </div>
      <DataTable
        dense
        rows={lines}
        columns={[
          { key: "sku", label: t("field.sku") },
          { key: "name", label: t("field.name") },
          { key: "expected", label: t("stock.expected"), type: "number", render: (l) => num(l.expected, Number.isInteger(l.expected) ? 0 : 3) },
          {
            key: "counted",
            label: t("stock.counted"),
            type: "number",
            render: (l) =>
              editable ? (
                <input
                  className="sv-num h-7 w-24 rounded border border-line bg-surface px-2 text-end"
                  inputMode="decimal"
                  value={counts[l.id] ?? ""}
                  onChange={(e) => setCounts((c) => ({ ...c, [l.id]: e.target.value.replace(/[^\d.,]/g, "") }))}
                  aria-label={`${t("stock.counted")} ${l.name}`}
                />
              ) : l.counted === null ? (
                <span className="text-faint">—</span>
              ) : (
                num(l.counted, Number.isInteger(l.counted) ? 0 : 3)
              ),
          },
          {
            key: "diff",
            label: t("stock.difference"),
            type: "number",
            render: (l) => {
              const c = counts[l.id];
              if (c === undefined || c === "") return <span className="text-faint">—</span>;
              const d = Number(c.replace(",", ".")) - l.expected;
              return <span className={d === 0 ? "" : d < 0 ? "text-danger" : "text-ok"}>{d > 0 ? "+" : ""}{num(d, Number.isInteger(d) ? 0 : 3)}</span>;
            },
          },
        ]}
      />
    </div>
  );
}

export function WarehousesPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="warehouses" kicker={t("nav.group.operations")} />;
}

export function SuppliersPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="suppliers" kicker={t("nav.group.operations")} />;
}

export function CategoriesPage() {
  const t = useAppStore((s) => s.t);
  return <ResourcePage resource="categories" kicker={t("nav.group.operations")} />;
}
