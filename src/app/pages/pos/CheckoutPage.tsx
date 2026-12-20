import { useEffect, useMemo, useRef, useState } from "react";
import { Banknote, CreditCard, Landmark, Minus, Plus, Printer, ReceiptText, ScrollText, Trash2, X } from "lucide-react";
import { computeLine } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useDebounced, useHotkeys, useRpc } from "@/lib/hooks";
import { useBarcodeScanner } from "@/shared/lib/barcode";
import { cn } from "@/shared/lib/cn";
import { Button } from "@/shared/ui/button";
import { Dialog } from "@/shared/ui/dialog";
import { Field, Select, Textarea } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { Badge } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { SearchBox } from "@/shared/data/Toolbar";
import { toast } from "@/shared/ui/toast";

interface PosProduct {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  unit: string;
  price: number;
  priceTtc: number;
  taxRate: number;
  trackStock: number;
  stockQty: number;
  categoryId: string | null;
}

interface CartLine {
  product: PosProduct;
  quantity: number;
  discountBp: number;
}

interface Session {
  id: string;
  reference: string;
  openedAt: string;
  openingFloat: number;
  totals: { byMethod: Record<string, number>; total: number; count: number; refunds: number };
}

const METHODS = [
  { id: "cash", icon: Banknote },
  { id: "card", icon: CreditCard },
  { id: "cheque", icon: ScrollText },
  { id: "transfer", icon: Landmark },
] as const;

export function CheckoutPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const session = useRpc<Session | null>("pos.session.current");

  if (session.loading && !session.data) return <div className="py-20 text-center text-muted">{t("common.loading")}</div>;
  if (!session.data) {
    return (
      <div className="sv-fade">
        <PageHeader kicker={t("nav.group.sales")} title={t("nav.checkout")} />
        {can("pos.session") ? <OpenSession onOpened={() => void session.reload()} /> : <p className="text-muted">{t("pos.noSessionNoRight")}</p>}
      </div>
    );
  }
  return <Register session={session.data} reloadSession={() => void session.reload()} />;
}

function OpenSession({ onOpened }: { onOpened: () => void }) {
  const t = useAppStore((s) => s.t);
  const [float, setFloat] = useState<number | null>(0);
  const [busy, setBusy] = useState(false);
  return (
    <div className="sv-panel sv-pop mx-auto mt-10 max-w-md p-7">
      <h2 className="text-[20px]">{t("pos.openTitle")}</h2>
      <p className="mt-1 text-muted">{t("pos.openBody")}</p>
      <Field label={t("pos.openingFloat")} className="mt-5">
        <MoneyInput value={float} onChange={setFloat} autoFocus />
      </Field>
      <Button
        variant="primary"
        size="lg"
        className="mt-5 w-full"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          const ok = await act(() => rpc("pos.session.open", { openingFloat: float ?? 0 }), t("pos.opened"));
          setBusy(false);
          if (ok) onOpened();
        }}
      >
        {t("pos.openAction")}
      </Button>
    </div>
  );
}

function Register({ session, reloadSession }: { session: Session; reloadSession: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const num = useAppStore((s) => s.num);
  const can = useAppStore((s) => s.can);
  const allowNegative = useAppStore((s) => s.boot?.settings.allowNegativeStock ?? false);
  const autoPrint = useAppStore((s) => Boolean(s.boot?.settings.receiptAutoPrint && s.boot?.settings.receiptPrinter));
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search, 150);
  const [category, setCategory] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [paying, setPaying] = useState(false);
  const [closing, setClosing] = useState(false);
  const [done, setDone] = useState<{ id: string; reference: string; total: number; change: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const products = useRpc<PosProduct[]>("pos.products", { search: debounced, categoryId: category });
  const categories = useRpc<{ id: string; label: string }[]>("resource.options", { resource: "categories" });
  const customers = useRpc<{ id: string; label: string }[]>("resource.options", { resource: "customers", limit: 500 });
  const recent = useRpc<{ id: string; reference: string; total: number; createdAt: string; refundOf: string | null }[]>("pos.recent", undefined, [session.totals.count, session.totals.refunds]);

  const totals = useMemo(() => {
    let net = 0;
    let tax = 0;
    for (const l of cart) {
      const r = computeLine({ quantity: l.quantity, unitPrice: l.product.price, discountBp: l.discountBp, taxRateBp: l.product.taxRate });
      net += r.net;
      tax += r.tax;
    }
    return { net, tax, total: net + tax, items: cart.reduce((s, l) => s + l.quantity, 0) };
  }, [cart]);

  function add(p: PosProduct) {
    setCart((prev) => {
      const existing = prev.find((l) => l.product.id === p.id);
      if (existing) return prev.map((l) => (l.product.id === p.id ? { ...l, quantity: l.quantity + 1 } : l));
      return [...prev, { product: p, quantity: 1, discountBp: 0 }];
    });
  }
  const setQty = (id: string, q: number) => setCart((prev) => (q <= 0 ? prev.filter((l) => l.product.id !== id) : prev.map((l) => (l.product.id === id ? { ...l, quantity: q } : l))));

  // A barcode reader types the code and presses Enter. The lookup goes to the
  // database (exact barcode, then SKU) so it does not depend on the debounced list.
  async function addByCode(raw: string): Promise<boolean> {
    const code = raw.trim();
    if (!code) return false;
    try {
      const p = await rpc<PosProduct | null>("pos.lookup", { code });
      if (p) {
        add(p);
        return true;
      }
    } catch (err) {
      toast.error(errorMessage(err));
      return false;
    }
    return false;
  }
  async function onSearchEnter() {
    if (await addByCode(search)) {
      setSearch("");
      return;
    }
    const list = products.data ?? [];
    if (list.length === 1) {
      add(list[0]);
      setSearch("");
    } else if (search.trim()) toast.error(t("barcode.notFound", { code: search.trim() }));
  }
  useBarcodeScanner((code) => {
    void addByCode(code).then((ok) => {
      if (!ok) toast.error(t("barcode.notFound", { code }));
    });
  }, !paying && !closing && !done);

  useHotkeys(
    {
      f2: () => searchRef.current?.focus(),
      f9: () => cart.length && setPaying(true),
      "ctrl+delete": () => setCart([]),
    },
    [cart.length],
  );

  return (
    <div className="sv-fade flex h-full min-h-0 flex-col">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="sv-kicker">
            {t("pos.sessionLabel")} {session.reference}
          </p>
          <h1 className="text-[24px]">{t("nav.checkout")}</h1>
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <span>
            {t("pos.sessionTotal")} <span className="sv-num text-ink">{money(session.totals.total)}</span> · {t("dashboard.ticketCount", { n: session.totals.count })}
          </span>
          {can("pos.session") ? (
            <Button onClick={() => setClosing(true)}>
              <X size={15} />
              {t("pos.closeSession")}
            </Button>
          ) : null}
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[1fr_400px]">
        <section className="flex min-h-0 flex-col">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div onKeyDown={(e) => e.key === "Enter" && void onSearchEnter()}>
              <SearchBox ref={searchRef} value={search} onChange={setSearch} placeholder={t("pos.searchHint")} />
            </div>
            <div className="flex flex-wrap gap-1">
              <button className={cn("sv-touch rounded-[var(--sv-radius)] border px-3 py-1.5 text-[13px]", !category ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface hover:bg-raised")} onClick={() => setCategory("")}>
                {t("common.all")}
              </button>
              {(categories.data ?? []).map((c) => (
                <button
                  key={c.id}
                  className={cn("sv-touch rounded-[var(--sv-radius)] border px-3 py-1.5 text-[13px]", category === c.id ? "border-accent bg-accent text-accent-ink" : "border-line bg-surface hover:bg-raised")}
                  onClick={() => setCategory(c.id)}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 overflow-auto pb-2">
            {(products.data ?? []).map((p) => {
              const out = Boolean(p.trackStock) && p.stockQty <= 0 && !allowNegative;
              return (
                <button
                  key={p.id}
                  disabled={out}
                  onClick={() => add(p)}
                  className="sv-panel sv-touch flex min-h-[92px] flex-col justify-between p-3 text-start transition-colors hover:border-accent disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="line-clamp-2 text-[13px] font-medium">{p.name}</span>
                  <span className="mt-2 flex items-end justify-between gap-1">
                    <span className="sv-num text-[14px] font-semibold text-accent">{money(p.priceTtc)}</span>
                    {p.trackStock ? <span className={cn("text-[11px]", p.stockQty <= 0 ? "text-danger" : "text-faint")}>{num(p.stockQty, 0)}</span> : null}
                  </span>
                </button>
              );
            })}
            {products.data && products.data.length === 0 ? <p className="col-span-full py-10 text-center text-muted">{t("table.noResults")}</p> : null}
          </div>
        </section>

        <aside className="sv-panel flex min-h-0 flex-col">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <span className="font-semibold">{t("pos.cart")}</span>
            {cart.length ? (
              <button className="text-[12px] text-muted hover:text-danger" onClick={() => setCart([])}>
                {t("pos.clear")}
              </button>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {cart.length === 0 ? <p className="px-4 py-12 text-center text-muted">{t("pos.emptyCart")}</p> : null}
            {cart.map((l) => {
              const r = computeLine({ quantity: l.quantity, unitPrice: l.product.price, discountBp: l.discountBp, taxRateBp: l.product.taxRate });
              return (
                <div key={l.product.id} className="border-b border-line/70 px-4 py-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-medium">{l.product.name}</span>
                    <span className="sv-num text-[13px]">{money(r.total)}</span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="flex items-center rounded-[var(--sv-radius)] border border-line">
                      <button className="sv-touch grid w-8 place-items-center hover:bg-raised" onClick={() => setQty(l.product.id, l.quantity - 1)} aria-label="-">
                        <Minus size={13} />
                      </button>
                      <input
                        className="sv-num w-12 bg-transparent text-center text-[13px] outline-none"
                        value={l.quantity}
                        inputMode="decimal"
                        onChange={(e) => {
                          const q = Number(e.target.value.replace(",", "."));
                          if (Number.isFinite(q)) setQty(l.product.id, q);
                        }}
                        aria-label={t("field.quantity")}
                      />
                      <button className="sv-touch grid w-8 place-items-center hover:bg-raised" onClick={() => setQty(l.product.id, l.quantity + 1)} aria-label="+">
                        <Plus size={13} />
                      </button>
                    </div>
                    <span className="text-[12px] text-faint">× {money(l.product.priceTtc)}</span>
                    <label className="ms-auto flex items-center gap-1 text-[12px] text-muted">
                      {t("pos.discount")}
                      <input
                        className="sv-num w-11 rounded border border-line bg-surface px-1 text-end"
                        value={l.discountBp / 100 || ""}
                        inputMode="decimal"
                        placeholder="0"
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(100, Number(e.target.value.replace(",", ".")) || 0));
                          setCart((prev) => prev.map((x) => (x.product.id === l.product.id ? { ...x, discountBp: Math.round(v * 100) } : x)));
                        }}
                        aria-label={t("pos.discount")}
                      />
                      %
                    </label>
                    <button className="text-faint hover:text-danger" onClick={() => setQty(l.product.id, 0)} aria-label={t("common.delete")}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="space-y-2 border-t border-line px-4 py-3">
            <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)} aria-label={t("field.customerId")}>
              <option value="">{t("pos.walkIn")}</option>
              {(customers.data ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </Select>
            <div className="flex justify-between text-[13px] text-muted">
              <span>{t("doc.subtotal")}</span>
              <span className="sv-num">{money(totals.net)}</span>
            </div>
            <div className="flex justify-between text-[13px] text-muted">
              <span>{t("doc.tax")}</span>
              <span className="sv-num">{money(totals.tax)}</span>
            </div>
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">{t("doc.total")}</span>
              <span className="sv-num text-[26px] font-semibold">{money(totals.total)}</span>
            </div>
            <Button variant="primary" size="lg" className="sv-touch w-full text-[15px]" disabled={!cart.length} onClick={() => setPaying(true)} title="F9">
              {t("pos.pay")} <span className="opacity-70">F9</span>
            </Button>
          </div>
          {recent.data?.length ? (
            <div className="max-h-40 overflow-auto border-t border-line px-4 py-2">
              <p className="mb-1 text-[11px] text-faint uppercase">{t("pos.recent")}</p>
              {recent.data.map((s) => (
                <div key={s.id} className="flex items-center justify-between py-0.5 text-[12px]">
                  <span className={cn(s.refundOf && "text-danger")}>{s.reference}</span>
                  <span className="flex items-center gap-2">
                    <span className="sv-num">{money(s.total)}</span>
                    <button className="text-faint hover:text-ink" onClick={() => void act(() => rpc("doc.receipt", { id: s.id, action: "print" }))} aria-label={t("pos.printReceipt")}>
                      <Printer size={13} />
                    </button>
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </aside>
      </div>
      <PaymentDialog
        open={paying}
        total={totals.total}
        onClose={() => setPaying(false)}
        onPay={async (paymentMethod, amountPaid) => {
          const result = await act(() =>
            rpc<{ id: string; reference: string; total: number; change: number }>("pos.sale.create", {
              lines: cart.map((l) => ({ productId: l.product.id, quantity: l.quantity, discountBp: l.discountBp })),
              paymentMethod,
              amountPaid,
              customerId: customerId || null,
            }),
          );
          if (result) {
            setPaying(false);
            setCart([]);
            setCustomerId("");
            setDone(result);
            // Ticket printer configured with automatic printing: print right away.
            if (autoPrint) void act(() => rpc("doc.receipt", { id: result.id, action: "print" }));
            reloadSession();
            void products.reload();
          }
        }}
      />
      <Dialog
        open={Boolean(done)}
        onClose={() => setDone(null)}
        size="sm"
        title={t("pos.saleDone")}
        footer={
          <>
            <Button onClick={() => done && void act(() => rpc("doc.receipt", { id: done.id, action: "pdf" }))}>
              <ReceiptText size={15} /> PDF
            </Button>
            <Button onClick={() => done && void act(() => rpc("doc.receipt", { id: done.id, action: "print" }))}>
              <Printer size={15} /> {t("pos.printReceipt")}
            </Button>
            <Button variant="primary" data-autofocus onClick={() => (setDone(null), searchRef.current?.focus())}>
              {t("pos.newSale")}
            </Button>
          </>
        }
      >
        {done ? (
          <div className="space-y-2 text-center">
            <p className="text-muted">{done.reference}</p>
            <p className="sv-num text-[28px] font-semibold">{money(done.total)}</p>
            {done.change > 0 ? (
              <p className="rounded-[var(--sv-radius)] bg-ok/10 px-3 py-3 text-[18px] text-ok">
                {t("pos.change")} : <span className="sv-num font-semibold">{money(done.change)}</span>
              </p>
            ) : null}
          </div>
        ) : null}
      </Dialog>
      <CloseSessionDialog session={session} open={closing} onClose={() => setClosing(false)} onClosed={reloadSession} />
    </div>
  );
}

function PaymentDialog({ open, total, onClose, onPay }: { open: boolean; total: number; onClose: () => void; onPay: (method: string, amountPaid: number) => Promise<void> }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [method, setMethod] = useState<string>("cash");
  const [paid, setPaid] = useState<number | null>(total);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) {
      setMethod("cash");
      setPaid(total);
    }
  }, [open, total]);
  const amount = method === "cash" ? (paid ?? 0) : total;
  const change = amount - total;
  const quick = [total, Math.ceil(total / 10000) * 10000, Math.ceil(total / 50000) * 50000, Math.ceil(total / 100000) * 100000, Math.ceil(total / 200000) * 200000].filter((v, i, a) => a.indexOf(v) === i);
  const submit = async () => {
    if (change < 0) return;
    setBusy(true);
    await onPay(method, amount);
    setBusy(false);
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t("pos.payment")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" loading={busy} disabled={change < 0} onClick={() => void submit()}>
            {t("pos.validate")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="space-y-4"
      >
        <div className="text-center">
          <p className="text-[12px] text-muted">{t("pos.toPay")}</p>
          <p className="sv-num text-[30px] font-semibold">{money(total)}</p>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {METHODS.map(({ id, icon: Icon }) => (
            <button
              type="button"
              key={id}
              onClick={() => setMethod(id)}
              className={cn("sv-touch flex flex-col items-center gap-1 rounded-[var(--sv-radius)] border px-2 py-2.5 text-[12px]", method === id ? "border-accent bg-accent/10 text-accent" : "border-line hover:bg-raised")}
            >
              <Icon size={18} />
              {t(`opt.paymentMethod.${id}`)}
            </button>
          ))}
        </div>
        {method === "cash" ? (
          <>
            <Field label={t("pos.received")}>
              <MoneyInput value={paid} onChange={setPaid} autoFocus />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {quick.map((q) => (
                <button type="button" key={q} onClick={() => setPaid(q)} className="sv-num rounded-[var(--sv-radius)] border border-line px-2 py-1 text-[12px] hover:bg-raised">
                  {money(q)}
                </button>
              ))}
            </div>
            <div className={cn("flex justify-between rounded-[var(--sv-radius)] px-3 py-2", change < 0 ? "bg-danger/10 text-danger" : "bg-ok/10 text-ok")}>
              <span>{change < 0 ? t("pos.missing") : t("pos.change")}</span>
              <span className="sv-num font-semibold">{money(Math.abs(change))}</span>
            </div>
          </>
        ) : (
          <Badge tone="accent">{t("pos.exactAmount")}</Badge>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function CloseSessionDialog({ session, open, onClose, onClosed }: { session: Session; open: boolean; onClose: () => void; onClosed: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [result, setResult] = useState<{ expected: number; counted: number; difference: number } | null>(null);
  const expected = session.openingFloat + (session.totals.byMethod.cash ?? 0);
  useEffect(() => {
    if (open) {
      setCounted(null);
      setNote("");
      setResult(null);
    }
  }, [open]);
  return (
    <Dialog
      open={open}
      onClose={result ? () => (onClose(), onClosed()) : onClose}
      size="sm"
      title={t("pos.closeSession")}
      footer={
        result ? (
          <Button variant="primary" onClick={() => (onClose(), onClosed())}>
            {t("common.close")}
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            <Button
              variant="primary"
              disabled={counted === null}
              onClick={async () => {
                const r = await act(() => rpc<{ expected: number; counted: number; difference: number }>("pos.session.close", { countedCash: counted ?? 0, note: note || null }), t("pos.closed"));
                if (r) setResult(r);
              }}
            >
              {t("pos.closeAction")}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <dl className="space-y-2">
          <Row label={t("pos.expectedCash")} value={money(result.expected)} />
          <Row label={t("pos.countedCash")} value={money(result.counted)} />
          <Row label={t("pos.difference")} value={money(result.difference)} tone={result.difference === 0 ? "ok" : "danger"} />
        </dl>
      ) : (
        <div className="space-y-3">
          <dl className="space-y-1.5 rounded-[var(--sv-radius)] bg-raised/50 p-3">
            <Row label={t("pos.openingFloat")} value={money(session.openingFloat)} />
            {Object.entries(session.totals.byMethod).map(([m, v]) => (
              <Row key={m} label={t(`opt.paymentMethod.${m}`)} value={money(v)} />
            ))}
            <Row label={t("pos.expectedCash")} value={money(expected)} strong />
          </dl>
          <Field label={t("pos.countedCash")}>
            <MoneyInput value={counted} onChange={setCounted} autoFocus />
          </Field>
          {counted !== null ? <Row label={t("pos.difference")} value={money(counted - expected)} tone={counted === expected ? "ok" : "danger"} /> : null}
          <Field label={t("field.notes")}>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
          </Field>
        </div>
      )}
    </Dialog>
  );
}

function Row({ label, value, tone, strong }: { label: string; value: string; tone?: "ok" | "danger"; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3 text-[13px]", strong && "font-semibold", tone === "ok" && "text-ok", tone === "danger" && "text-danger")}>
      <dt>{label}</dt>
      <dd className="sv-num">{value}</dd>
    </div>
  );
}

