import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Ban, Copy, FileDown, FileMinus, FilePlus2, Pencil, Plus, Printer, ScanBarcode, Send, ThumbsDown, ThumbsUp, Trash2, Wallet } from "lucide-react";
import { computeDocument, computeLine, todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc, RpcError } from "@/lib/rpc";
import { act, errorMessage, useHotkeys, useRpc } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { matchCode, useBarcodeScanner } from "@/shared/lib/barcode";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { ErrorState } from "@/shared/ui/empty-state";
import { Checkbox, Field, Input, Select, Textarea } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/toast";
import { DataTable, StatusBadge, type Column } from "@/shared/data/DataTable";
import { ListPage } from "@/shared/data/ListPage";

type Kind = "invoice" | "quote" | "credit_note";
type Row = Record<string, any>;
const PAYMENT_METHODS = ["cash", "transfer", "cheque", "card", "ccp"] as const;
const STATUSES: Record<Kind, string[]> = {
  invoice: ["draft", "issued", "partial", "paid", "cancelled"],
  quote: ["draft", "sent", "accepted", "rejected", "invoiced", "cancelled"],
  credit_note: ["draft", "issued", "partial", "paid", "cancelled"],
};
export const LIST_PATH: Record<Kind, string> = { invoice: "/invoices", quote: "/quotes", credit_note: "/credit-notes" };

export function InvoiceListPage({ kind }: { kind: Kind }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const date = useAppStore((s) => s.date);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const [status, setStatus] = useState("");
  const [overdue, setOverdue] = useState(false);
  useHotkeys({ "ctrl+n": () => can("invoice.write") && navigate(`/invoices/new?kind=${kind}`) }, [kind]);
  const today = todayIso();
  const columns: Column<Row>[] = [
    { key: "number", label: t("field.number"), render: (r) => r.number ?? <span className="text-faint italic">{t("invoice.draftNumber")}</span> },
    { key: "date", label: t("field.date"), type: "date" },
    { key: "customerName", label: t("field.customerId") },
    {
      key: "dueDate",
      label: kind === "quote" ? t("invoice.validUntil") : t("field.dueDate"),
      type: "date",
      render: (r) => {
        if (!r.dueDate) return <span className="text-faint">—</span>;
        const late = kind === "invoice" && ["issued", "partial"].includes(r.status) && r.dueDate < today;
        return <span className={late ? "font-medium text-danger" : ""}>{date(r.dueDate)}</span>;
      },
    },
    { key: "status", label: t("status.label"), type: "status" },
    { key: "subtotal", label: t("doc.subtotal"), type: "money" },
    { key: "total", label: t("doc.total"), type: "money" },
  ];
  if (kind !== "quote") {
    columns.push({
      key: "remaining",
      label: t("invoice.remaining"),
      type: "money",
      exportValue: (r) => (["issued", "partial"].includes(r.status) ? r.total - r.paid : 0),
      render: (r) => money(["issued", "partial"].includes(r.status) ? r.total - r.paid : 0),
    });
  }
  return (
    <ListPage<Row>
      method="invoice.list"
      title={t(`invoice.title.${kind}`)}
      kicker={t("nav.group.sales")}
      description={t(`invoice.description.${kind}`)}
      columns={columns}
      extraParams={{ kind, status, overdue }}
      onRowClick={(r) => navigate(`/invoices/${r.id}`)}
      headerActions={
        can("invoice.write") ? (
          <Button variant="primary" onClick={() => navigate(`/invoices/new?kind=${kind}`)} title="Ctrl+N">
            <Plus size={15} /> {t(`invoice.new.${kind}`)}
          </Button>
        ) : null
      }
      summary={(d) => (
        <span className="text-[13px] text-muted">
          {t("invoice.listTotal")} <span className="sv-num font-semibold text-ink">{money(d.amount ?? 0)}</span>
          {kind !== "quote" ? (
            <>
              {" · "}
              {t("invoice.listDue")} <span className="sv-num font-semibold text-ink">{money(d.due ?? 0)}</span>
            </>
          ) : null}
        </span>
      )}
      filters={
        <>
          <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("status.label")}>
            <option value="">
              {t("status.label")} : {t("common.all")}
            </option>
            {STATUSES[kind].map((s) => (
              <option key={s} value={s}>
                {t(`status.${s}`)}
              </option>
            ))}
          </Select>
          {kind === "invoice" ? <Checkbox label={t("invoice.overdueOnly")} checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> : null}
        </>
      }
    />
  );
}

interface EditLine {
  key: string;
  productId: string;
  description: string;
  quantity: string;
  unitPrice: number | null;
  discount: string;
  taxRate: number;
}

function newLine(defaultTax: number): EditLine {
  return { key: crypto.randomUUID(), productId: "", description: "", quantity: "1", unitPrice: null, discount: "", taxRate: defaultTax };
}

export function InvoiceEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const can = useAppStore((s) => s.can);
  const settings = useAppStore((s) => s.boot!.settings);
  const navigate = useNavigate();
  const existing = useRpc<Row>(id ? "invoice.get" : null, { id });
  const customers = useRpc<{ id: string; label: string }[]>("resource.options", { resource: "customers", limit: 500 });
  const products = useRpc<{ rows: Row[] }>("resource.list", { resource: "products", pageSize: 10000, filters: { active: true } });
  const taxes = useRpc<{ rows: Row[] }>("resource.list", { resource: "tax_rates", pageSize: 100, filters: { active: true } });
  const defaultTax = (taxes.data?.rows.find((r) => r.isDefault)?.rate as number | undefined) ?? 1900;
  const taxById = useMemo(() => new Map((taxes.data?.rows ?? []).map((r) => [r.id as string, r.rate as number])), [taxes.data]);

  const [kind, setKind] = useState<Kind>((params.get("kind") as Kind) || "invoice");
  const [head, setHead] = useState({ customerId: params.get("customerId") ?? "", date: todayIso(), dueDate: "", paymentMethod: "transfer", notes: "", terms: "" });
  const [lines, setLines] = useState<EditLine[]>([newLine(1900)]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (id) return;
    const due = new Date();
    due.setDate(due.getDate() + (kind === "quote" ? settings.quoteValidityDays : settings.paymentTermsDays));
    setHead((h) => ({ ...h, dueDate: due.toISOString().slice(0, 10), terms: h.terms || settings.documentFooter || "" }));
  }, [id, kind, settings]);
  useEffect(() => {
    if (!id) setLines((ls) => ls.map((l) => (l.productId || l.description ? l : { ...l, taxRate: defaultTax })));
  }, [defaultTax, id]);
  useEffect(() => {
    const d = existing.data;
    if (!d) return;
    if (d.invoice.status !== "draft") {
      navigate(`/invoices/${d.invoice.id}`, { replace: true });
      return;
    }
    setKind(d.invoice.kind);
    setHead({
      customerId: d.invoice.customerId,
      date: d.invoice.date,
      dueDate: d.invoice.dueDate ?? "",
      paymentMethod: d.invoice.paymentMethod,
      notes: d.invoice.notes ?? "",
      terms: d.invoice.terms ?? "",
    });
    setLines(
      (d.lines as Row[]).map((l) => ({
        key: l.id,
        productId: l.productId ?? "",
        description: l.description,
        quantity: String(l.quantity),
        unitPrice: l.unitPrice,
        discount: l.discountBp ? String(l.discountBp / 100) : "",
        taxRate: l.taxRate,
      })),
    );
  }, [existing.data, navigate]);

  const parsed = lines.map((l) => ({
    productId: l.productId || null,
    description: l.description.trim(),
    quantity: Number(l.quantity.replace(",", ".")),
    unitPrice: l.unitPrice ?? 0,
    discountBp: Math.round(Math.min(100, Math.max(0, Number(l.discount.replace(",", ".")) || 0)) * 100),
    taxRate: l.taxRate,
  }));
  const totals = computeDocument(
    parsed.filter((l) => l.quantity > 0).map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, discountBp: l.discountBp, taxRateBp: l.taxRate })),
    { cashPayment: head.paymentMethod === "cash" && kind !== "quote", stamp: settings.stampDuty },
  );

  const update = (key: string, patch: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  function pickProduct(key: string, productId: string) {
    const p = products.data?.rows.find((r) => r.id === productId);
    if (!p) return update(key, { productId: "" });
    update(key, { productId, description: p.name, unitPrice: p.price, taxRate: taxById.get(p.taxRateId) ?? defaultTax });
  }

  // Barcode reader: a scan adds the product (or one more of it) to the document.
  const [scanCode, setScanCode] = useState("");
  async function addScanned(raw: string) {
    const code = raw.trim();
    if (!code) return;
    // In memory first; otherwise ask the database (list still loading, or a
    // product created since the page opened).
    let p = matchCode(products.data?.rows ?? [], code);
    if (!p) {
      try {
        const found = await rpc<{ rows: Row[] }>("resource.list", { resource: "products", search: code, pageSize: 20, filters: { active: true } });
        p = matchCode(found.rows, code);
      } catch {
        p = undefined;
      }
    }
    if (!p) {
      toast.error(t("barcode.notFound", { code }));
      return;
    }
    const product = p;
    setLines((ls) => {
      const same = ls.find((l) => l.productId === product.id && !l.discount);
      if (same) {
        const q = Number(same.quantity.replace(",", ".")) || 0;
        return ls.map((l) => (l.key === same.key ? { ...l, quantity: String(q + 1) } : l));
      }
      const line: EditLine = { ...newLine(defaultTax), productId: product.id, description: product.name, unitPrice: product.price, taxRate: taxById.get(product.taxRateId) ?? defaultTax };
      const empty = ls.findIndex((l) => !l.productId && !l.description.trim() && l.unitPrice == null);
      return empty >= 0 ? ls.map((l, i) => (i === empty ? { ...line, key: l.key } : l)) : [...ls, line];
    });
    toast.success(t("barcode.added", { name: p.name }));
  }
  useBarcodeScanner((code) => void addScanned(code));

  async function save(issue = false) {
    const local: Record<string, string> = {};
    if (!head.customerId) local.customerId = t("validation.required");
    parsed.forEach((l, i) => {
      if (!l.description) local[`line${i}`] = t("invoice.err.lineDescription");
      else if (!(l.quantity > 0)) local[`line${i}`] = t("invoice.err.lineQuantity");
    });
    setErrors(local);
    if (Object.keys(local).length) {
      toast.error(t("error.validation"));
      return;
    }
    setSaving(true);
    try {
      const r = await rpc<{ id: string }>("invoice.save", {
        id,
        kind,
        ...head,
        dueDate: head.dueDate || null,
        notes: head.notes || null,
        terms: head.terms || null,
        lines: parsed,
      });
      if (issue && (await confirm({ title: t(`invoice.issueTitle.${kind}`), body: t("invoice.issueBody") }))) {
        const res = await rpc<{ number: string }>("invoice.issue", { id: r.id });
        toast.success(t("invoice.issued", { number: res.number }));
      } else toast.success(t("common.saved"));
      navigate(`/invoices/${r.id}`, { replace: true });
    } catch (e) {
      if (e instanceof RpcError && Object.keys(e.fields).length) setErrors(Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, t(`validation.${v}`)])));
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  }

  useHotkeys({ "ctrl+s": () => void save(false), "ctrl+enter": () => void save(true) }, [head, lines, kind]);

  if (existing.error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(existing.error)} />;
  const rates = [...new Set([...(taxes.data?.rows ?? []).map((r) => r.rate as number)])];
  return (
    <div className="sv-fade pb-10">
      <PageHeader
        kicker={t(`invoice.title.${kind}`)}
        title={id ? t(`invoice.edit.${kind}`) : t(`invoice.new.${kind}`)}
        actions={
          <>
            <Button onClick={() => navigate(id ? `/invoices/${id}` : LIST_PATH[kind])}>
              <ArrowLeft size={15} className="sv-flip" /> {t("common.back")}
            </Button>
            <Button loading={saving} onClick={() => void save(false)} title="Ctrl+S">
              {t("invoice.saveDraft")}
            </Button>
            {can("invoice.validate") ? (
              <Button variant="primary" loading={saving} onClick={() => void save(true)} title="Ctrl+Enter">
                <Send size={15} /> {t(`invoice.saveIssue.${kind}`)}
              </Button>
            ) : null}
          </>
        }
      />
      <section className="sv-panel mb-4 grid gap-4 p-5 md:grid-cols-3 xl:grid-cols-5">
        <Field label={t("field.customerId")} required error={errors.customerId} className="md:col-span-2">
          <Select value={head.customerId} onChange={(e) => setHead({ ...head, customerId: e.target.value })} aria-invalid={Boolean(errors.customerId)}>
            <option value="">{t("common.choose")}</option>
            {(customers.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t("field.date")} required>
          <Input type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} />
        </Field>
        <Field label={kind === "quote" ? t("invoice.validUntil") : t("field.dueDate")}>
          <Input type="date" value={head.dueDate} onChange={(e) => setHead({ ...head, dueDate: e.target.value })} />
        </Field>
        <Field label={t("field.paymentMethod")} hint={head.paymentMethod === "cash" && kind !== "quote" && settings.stampDuty.enabled ? t("invoice.stampHint") : undefined}>
          <Select value={head.paymentMethod} onChange={(e) => setHead({ ...head, paymentMethod: e.target.value })}>
            {PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(`opt.paymentMethod.${m}`)}
              </option>
            ))}
          </Select>
        </Field>
      </section>

      <section className="sv-panel mb-4 overflow-x-auto">
        <table className="w-full min-w-[900px] text-[13px]">
          <thead>
            <tr className="border-b border-line bg-raised/60 text-[12px] text-muted">
              <th className="w-[22%] px-3 py-2 text-start font-medium">{t("field.productId")}</th>
              <th className="px-3 py-2 text-start font-medium">{t("field.description")}</th>
              <th className="w-24 px-3 py-2 text-end font-medium">{t("field.quantity")}</th>
              <th className="w-40 px-3 py-2 text-end font-medium">{t("field.unitPrice")}</th>
              <th className="w-20 px-3 py-2 text-end font-medium">{t("field.discount")} %</th>
              <th className="w-24 px-3 py-2 text-end font-medium">{t("field.taxRate")}</th>
              <th className="w-36 px-3 py-2 text-end font-medium">{t("doc.lineTotal")}</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const p = parsed[i];
              const lt = computeLine({ quantity: p.quantity > 0 ? p.quantity : 0, unitPrice: p.unitPrice, discountBp: p.discountBp, taxRateBp: p.taxRate });
              return (
                <tr key={l.key} className={cn("border-b border-line/70 align-top", errors[`line${i}`] && "bg-danger/5")}>
                  <td className="px-2 py-1.5">
                    <Select value={l.productId} onChange={(e) => pickProduct(l.key, e.target.value)} aria-label={t("field.productId")}>
                      <option value="">{t("invoice.freeLine")}</option>
                      {(products.data?.rows ?? []).map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input value={l.description} maxLength={500} onChange={(e) => update(l.key, { description: e.target.value })} aria-label={t("field.description")} aria-invalid={Boolean(errors[`line${i}`])} />
                    {errors[`line${i}`] ? <span className="text-[11px] text-danger">{errors[`line${i}`]}</span> : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <Input className="sv-num text-end" inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value.replace(/[^\d.,]/g, "") })} aria-label={t("field.quantity")} />
                  </td>
                  <td className="px-2 py-1.5">
                    <MoneyInput value={l.unitPrice} onChange={(v) => update(l.key, { unitPrice: v })} aria-label={t("field.unitPrice")} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input className="sv-num text-end" inputMode="decimal" value={l.discount} placeholder="0" onChange={(e) => update(l.key, { discount: e.target.value.replace(/[^\d.,]/g, "") })} aria-label={t("field.discount")} />
                  </td>
                  <td className="px-2 py-1.5">
                    <Select value={String(l.taxRate)} onChange={(e) => update(l.key, { taxRate: Number(e.target.value) })} aria-label={t("field.taxRate")}>
                      {[...new Set([...rates, l.taxRate])]
                        .sort((a, b) => b - a)
                        .map((r) => (
                          <option key={r} value={r}>
                            {r / 100} %
                          </option>
                        ))}
                    </Select>
                  </td>
                  <td className="sv-num px-3 py-2.5 text-end">{money(lt.total)}</td>
                  <td className="px-1 py-1.5">
                    <Button size="sm" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label={t("common.delete")}>
                      <Trash2 size={14} />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-3 px-3 py-2">
          <Button size="sm" onClick={() => setLines((ls) => [...ls, newLine(defaultTax)])}>
            <Plus size={14} /> {t("invoice.addLine")}
          </Button>
          <div className="relative w-64" data-barcode-native>
            <ScanBarcode size={15} className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              className="ps-8"
              value={scanCode}
              maxLength={60}
              placeholder={t("barcode.placeholder")}
              aria-label={t("barcode.scan")}
              onChange={(e) => setScanCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void addScanned(scanCode);
                  setScanCode("");
                }
              }}
            />
          </div>
          <span className="text-[12px] text-faint">{t("barcode.hint")}</span>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <section className="sv-panel grid gap-3 p-5">
          <Field label={t("field.notes")}>
            <Textarea value={head.notes} maxLength={2000} onChange={(e) => setHead({ ...head, notes: e.target.value })} />
          </Field>
          <Field label={t("invoice.terms")}>
            <Textarea value={head.terms} maxLength={2000} onChange={(e) => setHead({ ...head, terms: e.target.value })} />
          </Field>
        </section>
        <TotalsBox totals={totals} />
      </div>
    </div>
  );
}

interface Totals {
  subtotal: number;
  discount: number;
  tax: number;
  stampDuty: number;
  total: number;
  taxBreakdown: { rateBp: number; base: number; tax: number }[];
}

function TotalsBox({ totals }: { totals: Totals }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  return (
    <section className="sv-panel space-y-1.5 p-5 text-[13px]">
      {totals.discount ? <TotalLine label={t("doc.discount")} value={`− ${money(totals.discount)}`} /> : null}
      <TotalLine label={t("doc.subtotal")} value={money(totals.subtotal)} />
      {totals.taxBreakdown.map((b) => (
        <TotalLine key={b.rateBp} label={`${t("doc.tax")} ${b.rateBp / 100} %`} value={money(b.tax)} muted />
      ))}
      {totals.stampDuty ? <TotalLine label={t("doc.stampDuty")} value={money(totals.stampDuty)} /> : null}
      <div className="flex items-baseline justify-between border-t border-line pt-2">
        <span className="font-semibold">{t("doc.totalTtc")}</span>
        <span className="sv-num text-[22px] font-semibold">{money(totals.total)}</span>
      </div>
    </section>
  );
}

function TotalLine({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-4", muted && "text-muted")}>
      <span>{label}</span>
      <span className="sv-num">{value}</span>
    </div>
  );
}

export function InvoiceDetailPage() {
  const { id } = useParams();
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const date = useAppStore((s) => s.date);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const { data, error, reload } = useRpc<Row>("invoice.get", { id });
  const [paying, setPaying] = useState(false);
  if (error) return <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} action={<Button onClick={() => navigate(-1)}>{t("common.back")}</Button>} />;
  if (!data) return <p className="py-10 text-center text-muted">{t("common.loading")}</p>;
  const inv = data.invoice as Row;
  const kind = inv.kind as Kind;
  const run = async (method: string, payload: Row, success: string, after?: (r: any) => void) => {
    const r = await act(() => rpc(method, payload), success || undefined);
    if (r !== undefined) {
      after?.(r);
      void reload();
    }
  };
  const remaining = inv.total - inv.paid;
  const doc = (action: "pdf" | "print") => void act(() => rpc("doc.invoice", { id: inv.id, action }));

  return (
    <div className="sv-fade pb-10">
      <PageHeader
        kicker={t(`invoice.title.${kind}`)}
        title={inv.number ?? t("invoice.draftNumber")}
        description={`${data.customer?.name ?? ""} · ${date(inv.date)}`}
        actions={
          <>
            <Button onClick={() => navigate(LIST_PATH[kind])}>
              <ArrowLeft size={15} className="sv-flip" /> {t("common.back")}
            </Button>
            <Button onClick={() => doc("print")}>
              <Printer size={15} /> {t("export.print")}
            </Button>
            <Button onClick={() => doc("pdf")}>
              <FileDown size={15} /> PDF
            </Button>
            {inv.status === "draft" && can("invoice.write") ? (
              <>
                <Button
                  variant="ghost"
                  aria-label={t("common.delete")}
                  onClick={async () => {
                    if (await confirm({ title: t("common.deleteTitle"), body: t("invoice.deleteDraftBody"), danger: true })) {
                      if (await act(() => rpc("invoice.delete", { id: inv.id }), t("common.deleted"))) navigate(LIST_PATH[kind]);
                    }
                  }}
                >
                  <Trash2 size={15} />
                </Button>
                <Button onClick={() => navigate(`/invoices/${inv.id}/edit`)}>
                  <Pencil size={15} /> {t("common.edit")}
                </Button>
              </>
            ) : null}
            {inv.status === "draft" && can("invoice.validate") ? (
              <Button
                variant="primary"
                onClick={async () => {
                  if (await confirm({ title: t(`invoice.issueTitle.${kind}`), body: t("invoice.issueBody") }))
                    void run("invoice.issue", { id: inv.id }, "", (r) => toast.success(t("invoice.issued", { number: r.number })));
                }}
              >
                <Send size={15} /> {t(`invoice.issueAction.${kind}`)}
              </Button>
            ) : null}
            {kind === "quote" && inv.status === "sent" && can("invoice.write") ? (
              <>
                <Button onClick={() => void run("invoice.setQuoteStatus", { id: inv.id, status: "rejected" }, t("common.saved"))}>
                  <ThumbsDown size={15} /> {t("invoice.reject")}
                </Button>
                <Button onClick={() => void run("invoice.setQuoteStatus", { id: inv.id, status: "accepted" }, t("common.saved"))}>
                  <ThumbsUp size={15} /> {t("invoice.accept")}
                </Button>
              </>
            ) : null}
            {kind === "quote" && ["sent", "accepted"].includes(inv.status) && can("invoice.write") ? (
              <Button variant="primary" onClick={() => void run("invoice.convertQuote", { id: inv.id }, t("invoice.converted"), (r) => navigate(`/invoices/${r.id}`))}>
                <FilePlus2 size={15} /> {t("invoice.convert")}
              </Button>
            ) : null}
            {kind !== "quote" && ["issued", "partial"].includes(inv.status) && can("invoice.payment") ? (
              <Button variant="primary" onClick={() => setPaying(true)}>
                <Wallet size={15} /> {kind === "credit_note" ? t("invoice.recordRefund") : t("invoice.recordPayment")}
              </Button>
            ) : null}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge status={inv.status} />
        {data.source ? (
          <span className="text-[13px] text-muted">
            {t("invoice.from")}{" "}
            <Link to={`/invoices/${data.source.id}`} className="text-accent hover:underline">
              {t(`invoice.kind.${data.source.kind}`)} {data.source.number ?? t("invoice.draftNumber")}
            </Link>
          </span>
        ) : null}
        {(data.derived as Row[]).map((d) => (
          <Link key={d.id} to={`/invoices/${d.id}`} className="text-[13px] text-accent hover:underline">
            → {t(`invoice.kind.${d.kind}`)} {d.number ?? t("invoice.draftNumber")}
          </Link>
        ))}
        <span className="ms-auto flex gap-1">
          {can("invoice.write") ? (
            <Button size="sm" variant="ghost" onClick={() => void run("invoice.duplicate", { id: inv.id }, t("invoice.duplicated"), (r) => navigate(`/invoices/${r.id}/edit`))}>
              <Copy size={14} /> {t("invoice.duplicate")}
            </Button>
          ) : null}
          {kind === "invoice" && ["issued", "partial", "paid"].includes(inv.status) && can("invoice.write") ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                if (await confirm({ title: t("invoice.creditNoteTitle"), body: t("invoice.creditNoteBody") }))
                  void run("invoice.creditNote", { id: inv.id }, t("invoice.creditNoteCreated"), (r) => navigate(`/invoices/${r.id}/edit`));
              }}
            >
              <FileMinus size={14} /> {t("invoice.creditNote")}
            </Button>
          ) : null}
          {["issued", "sent", "accepted"].includes(inv.status) && inv.paid === 0 && can("invoice.validate") ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const reason = await confirm({ title: t("invoice.cancelTitle"), body: t("invoice.cancelBody"), danger: true, input: { label: t("invoice.cancelReason"), minLength: 3 } });
                if (reason) void run("invoice.cancel", { id: inv.id, reason }, t("invoice.cancelled"));
              }}
            >
              <Ban size={14} /> {t("common.cancelAction")}
            </Button>
          ) : null}
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          <section className="sv-panel grid gap-4 p-5 md:grid-cols-2">
            <div>
              <p className="sv-kicker mb-1">{t("field.customerId")}</p>
              <p className="font-medium">{data.customer?.name}</p>
              <p className="text-[13px] text-muted">{[data.customer?.address, data.customer?.city].filter(Boolean).join(", ")}</p>
              <p className="text-[12px] text-faint">{[data.customer?.nif && `NIF ${data.customer.nif}`, data.customer?.rc && `RC ${data.customer.rc}`].filter(Boolean).join(" · ")}</p>
            </div>
            <dl className="grid grid-cols-2 gap-2 text-[13px]">
              <dt className="text-muted">{t("field.date")}</dt>
              <dd>{date(inv.date)}</dd>
              <dt className="text-muted">{kind === "quote" ? t("invoice.validUntil") : t("field.dueDate")}</dt>
              <dd>{inv.dueDate ? date(inv.dueDate) : "—"}</dd>
              <dt className="text-muted">{t("field.paymentMethod")}</dt>
              <dd>{t(`opt.paymentMethod.${inv.paymentMethod}`)}</dd>
            </dl>
          </section>
          <DataTable
            rows={data.lines}
            columns={[
              { key: "description", label: t("field.description") },
              { key: "quantity", label: t("field.quantity"), type: "number" },
              { key: "unitPrice", label: t("field.unitPrice"), type: "money" },
              { key: "discountBp", label: t("field.discount"), type: "percent" },
              { key: "taxRate", label: t("field.taxRate"), type: "percent" },
              { key: "net", label: t("doc.lineNet"), type: "money" },
              { key: "total", label: t("doc.lineTotal"), type: "money" },
            ]}
          />
          {inv.notes || inv.terms ? (
            <section className="sv-panel space-y-2 p-5 text-[13px]">
              {inv.notes ? <p className="whitespace-pre-wrap">{inv.notes}</p> : null}
              {inv.terms ? <p className="whitespace-pre-wrap text-muted">{inv.terms}</p> : null}
            </section>
          ) : null}
        </div>
        <div className="space-y-4">
          <TotalsBox totals={{ subtotal: inv.subtotal, discount: inv.discount, tax: inv.tax, stampDuty: inv.stampDuty, total: inv.total, taxBreakdown: data.taxBreakdown }} />
          {kind !== "quote" ? (
            <section className="sv-panel">
              <div className="flex items-center justify-between border-b border-line px-5 py-3">
                <h2 className="text-[15px]">{t("invoice.payments")}</h2>
                <span className={cn("sv-num text-[13px]", remaining > 0 && inv.status !== "cancelled" ? "text-warn" : "text-ok")}>
                  {t("invoice.remaining")} {money(inv.status === "cancelled" ? 0 : remaining)}
                </span>
              </div>
              {(data.payments as Row[]).length === 0 ? <p className="px-5 py-4 text-[13px] text-muted">{t("invoice.noPayments")}</p> : null}
              {(data.payments as Row[]).map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border-b border-line/60 px-5 py-2 text-[13px] last:border-b-0">
                  <span>
                    {date(p.date)} · {t(`opt.paymentMethod.${p.method}`)}
                    {p.reference ? <span className="text-faint"> · {p.reference}</span> : null}
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="sv-num">{money(p.amount)}</span>
                    {can("invoice.payment") ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("common.delete")}
                        onClick={async () => {
                          if (await confirm({ title: t("invoice.deletePayment"), body: t("invoice.deletePaymentBody"), danger: true }))
                            void run("invoice.payment.delete", { id: p.id }, t("common.deleted"));
                        }}
                      >
                        <Trash2 size={13} />
                      </Button>
                    ) : null}
                  </span>
                </div>
              ))}
            </section>
          ) : null}
        </div>
      </div>
      <PaymentDialog open={paying} invoice={inv} remaining={remaining} onClose={() => setPaying(false)} onSaved={() => void reload()} />
    </div>
  );
}

function PaymentDialog({ open, invoice, remaining, onClose, onSaved }: { open: boolean; invoice: Row; remaining: number; onClose: () => void; onSaved: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const isActive = useAppStore((s) => s.isActive);
  const accounts = useRpc<{ id: string; label: string }[]>(isActive("finance") ? "resource.options" : null, { resource: "finance_accounts" });
  const [form, setForm] = useState({ date: todayIso(), method: "transfer", reference: "", accountId: "" });
  const [amount, setAmount] = useState<number | null>(remaining);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setAmount(remaining);
      setForm({ date: todayIso(), method: invoice.paymentMethod, reference: "", accountId: accounts.data?.[0]?.id ?? "" });
    }
  }, [open, remaining, invoice.paymentMethod, accounts.data]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={invoice.kind === "credit_note" ? t("invoice.recordRefund") : t("invoice.recordPayment")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={!amount || amount <= 0 || amount > remaining}
            onClick={async () => {
              setBusy(true);
              const ok = await act(
                () => rpc("invoice.payment.add", { invoiceId: invoice.id, amount, ...form, reference: form.reference || null, accountId: form.accountId || null }),
                t("invoice.paymentRecorded"),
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
      <div className="space-y-3">
        <Field
          label={t("field.amount")}
          required
          hint={t("invoice.remainingHint", { amount: money(remaining) })}
          error={amount !== null && amount > remaining ? t("invoice.err.overpayment") : null}
        >
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("field.date")} required>
            <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </Field>
          <Field label={t("field.paymentMethod")}>
            <Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`opt.paymentMethod.${m}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t("field.reference")}>
          <Input value={form.reference} maxLength={80} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
        </Field>
        {accounts.data ? (
          <Field label={t("field.accountId")} hint={t("invoice.accountHint")}>
            <Select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
              <option value="">—</option>
              {accounts.data.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}
