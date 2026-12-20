import { useState } from "react";
import { Printer, RotateCcw, FileDown } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { Select } from "@/shared/ui/input";
import { Badge } from "@/shared/ui/misc";
import { DataTable, StatusBadge, type Column } from "@/shared/data/DataTable";
import { ListPage } from "@/shared/data/ListPage";

type Sale = Record<string, any>;

export function PosSalesPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [method, setMethod] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const columns: Column<Sale>[] = [
    { key: "reference", label: t("field.reference") },
    { key: "createdAt", label: t("field.date"), type: "datetime" },
    { key: "customerName", label: t("field.customerId"), render: (r) => r.customerName ?? <span className="text-faint">{t("pos.walkIn")}</span> },
    { key: "userName", label: t("pos.cashier") },
    { key: "paymentMethod", label: t("field.paymentMethod"), render: (r) => t(`opt.paymentMethod.${r.paymentMethod}`), exportValue: (r) => t(`opt.paymentMethod.${r.paymentMethod}`) },
    { key: "status", label: t("status.label"), type: "status" },
    { key: "total", label: t("doc.total"), type: "money" },
  ];
  return (
    <>
      <ListPage<Sale>
        method="pos.sales.list"
        title={t("nav.posSales")}
        kicker={t("nav.group.sales")}
        description={t("pos.salesDescription")}
        columns={columns}
        extraParams={{ paymentMethod: method }}
        reloadKey={reloadKey}
        onRowClick={(r) => setOpen(r.id)}
        summary={(d) => (
          <span className="text-[13px] text-muted">
            {t("pos.periodTotal")} <span className="sv-num font-semibold text-ink">{money(d.amount ?? 0)}</span>
          </span>
        )}
        filters={
          <Select className="w-auto" value={method} onChange={(e) => setMethod(e.target.value)} aria-label={t("field.paymentMethod")}>
            <option value="">{t("field.paymentMethod")} : {t("common.all")}</option>
            {["cash", "card", "cheque", "transfer"].map((m) => (
              <option key={m} value={m}>
                {t(`opt.paymentMethod.${m}`)}
              </option>
            ))}
          </Select>
        }
      />
      <SaleDialog id={open} onClose={() => setOpen(null)} onChanged={() => setReloadKey((k) => k + 1)} />
    </>
  );
}

function SaleDialog({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const num = useAppStore((s) => s.num);
  const date = useAppStore((s) => s.date);
  const can = useAppStore((s) => s.can);
  const { data } = useRpc<{ sale: Sale; lines: Sale[] }>(id ? "pos.sales.get" : null, { id });
  const sale = data?.sale;
  const refundable = sale && !sale.refundOf && sale.status === "completed" && can("pos.refund");
  return (
    <Dialog
      open={Boolean(id)}
      onClose={onClose}
      size="lg"
      title={sale ? `${t("pos.sale")} ${sale.reference}` : t("common.loading")}
      footer={
        sale ? (
          <>
            {refundable ? (
              <Button
                variant="danger"
                onClick={async () => {
                  const reason = await confirm({ title: t("pos.refundTitle"), body: t("pos.refundBody"), danger: true, confirmLabel: t("pos.refund"), input: { label: t("pos.refundReason"), minLength: 3 } });
                  if (!reason) return;
                  if (await act(() => rpc("pos.sale.refund", { id: sale.id, reason }), t("pos.refunded"))) {
                    onChanged();
                    onClose();
                  }
                }}
              >
                <RotateCcw size={15} /> {t("pos.refund")}
              </Button>
            ) : null}
            <Button onClick={() => void act(() => rpc("doc.receipt", { id: sale.id, action: "pdf" }))}>
              <FileDown size={15} /> PDF
            </Button>
            <Button variant="primary" onClick={() => void act(() => rpc("doc.receipt", { id: sale.id, action: "print" }))}>
              <Printer size={15} /> {t("pos.printReceipt")}
            </Button>
          </>
        ) : null
      }
    >
      {sale && data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
            <Info label={t("field.date")} value={`${date(sale.createdAt)} ${String(sale.createdAt).slice(11, 16)}`} />
            <Info label={t("pos.cashier")} value={sale.userName} />
            <Info label={t("pos.sessionLabel")} value={sale.sessionReference} />
            <Info label={t("field.customerId")} value={sale.customerName ?? t("pos.walkIn")} />
            <Info label={t("field.paymentMethod")} value={t(`opt.paymentMethod.${sale.paymentMethod}`)} />
            <div>
              <StatusBadge status={sale.status} /> {sale.refundOf ? <Badge tone="danger">{t("pos.isRefund")}</Badge> : null}
            </div>
          </div>
          <DataTable
            dense
            rows={data.lines}
            columns={[
              { key: "name", label: t("field.description") },
              { key: "quantity", label: t("field.quantity"), type: "number", render: (r) => num(r.quantity, Number.isInteger(r.quantity) ? 0 : 3) },
              { key: "unitPrice", label: t("field.unitPrice"), type: "money" },
              { key: "discountBp", label: t("field.discount"), type: "percent" },
              { key: "taxRate", label: t("field.taxRate"), type: "percent" },
              { key: "total", label: t("doc.total"), type: "money" },
            ]}
          />
          <div className="ms-auto w-72 space-y-1 text-[13px]">
            <Total label={t("doc.subtotal")} value={money(sale.subtotal)} />
            <Total label={t("doc.tax")} value={money(sale.tax)} />
            <Total label={t("doc.total")} value={money(sale.total)} strong />
            {sale.paymentMethod === "cash" ? (
              <>
                <Total label={t("pos.received")} value={money(sale.amountPaid)} />
                <Total label={t("pos.change")} value={money(sale.change)} />
              </>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="py-8 text-center text-muted">{t("common.loading")}</p>
      )}
    </Dialog>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[11px] text-faint">{label}</div>
      <div>{value}</div>
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? "border-t border-line pt-1 text-[15px] font-semibold" : "text-muted"}`}>
      <span>{label}</span>
      <span className="sv-num">{value}</span>
    </div>
  );
}

export function PosSessionsPage() {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const [status, setStatus] = useState("");
  const columns: Column<Sale>[] = [
    { key: "reference", label: t("field.reference") },
    { key: "userName", label: t("pos.cashier") },
    { key: "openedAt", label: t("pos.openedAt"), type: "datetime" },
    { key: "closedAt", label: t("pos.closedAt"), type: "datetime" },
    { key: "status", label: t("status.label"), type: "status" },
    { key: "salesCount", label: t("pos.tickets"), type: "integer" },
    { key: "salesTotal", label: t("pos.sessionTotal"), type: "money" },
    { key: "openingFloat", label: t("pos.openingFloat"), type: "money" },
    { key: "expectedCash", label: t("pos.expectedCash"), type: "money" },
    { key: "countedCash", label: t("pos.countedCash"), type: "money" },
    {
      key: "difference",
      label: t("pos.difference"),
      type: "money",
      exportValue: (r) => (r.countedCash === null ? null : r.countedCash - r.expectedCash),
      render: (r) =>
        r.countedCash === null || r.countedCash === undefined ? (
          <span className="text-faint">—</span>
        ) : (
          <span className={r.countedCash - r.expectedCash === 0 ? "text-ok" : "text-danger"}>{money(r.countedCash - r.expectedCash)}</span>
        ),
    },
  ];
  return (
    <ListPage<Sale>
      method="pos.session.list"
      title={t("nav.posSessions")}
      kicker={t("nav.group.sales")}
      description={t("pos.sessionsDescription")}
      columns={columns}
      withSearch={false}
      withDates={false}
      extraParams={{ status }}
      filters={
        <Select className="w-auto" value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t("status.label")}>
          <option value="">{t("status.label")} : {t("common.all")}</option>
          <option value="open">{t("status.open")}</option>
          <option value="closed">{t("status.closed")}</option>
        </Select>
      }
    />
  );
}
