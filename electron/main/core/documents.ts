/**
 * HTML templates for printable documents. Output is rendered to PDF or sent
 * to the printer by the platform layer (hidden, sandboxed BrowserWindow).
 * All dynamic text is escaped.
 */
import { formatDate, formatMoney, formatNumber } from "../../../shared/calc";
import { translate, type Locale } from "../../../shared/i18n";
import { amountInWords } from "../../../shared/words";

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface DocContext {
  locale: Locale;
  currency: string;
  dateFormat: string;
  accent: string;
  company: Record<string, unknown> | null;
  footer: string;
  legalMentions: string;
  /** Paper width of the receipt (ticket) printer. */
  receiptWidthMm?: number;
}

export function tr(ctx: DocContext, key: string, params?: Record<string, unknown>): string {
  return translate(ctx.locale, key, params);
}

export function money(ctx: DocContext, v: number): string {
  return esc(formatMoney(v, ctx.currency, ctx.locale));
}

export function date(ctx: DocContext, v: string | null | undefined): string {
  return esc(formatDate(v, ctx.locale, ctx.dateFormat));
}

export function shell(ctx: DocContext, title: string, body: string, opts: { pageSize?: "A4" | "receipt"; landscape?: boolean } = {}): string {
  const dir = ctx.locale === "ar" ? "rtl" : "ltr";
  const receipt = opts.pageSize === "receipt";
  const rw = ctx.receiptWidthMm === 58 ? 58 : 80;
  return `<!doctype html><html lang="${ctx.locale}" dir="${dir}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${esc(title)}</title><style>
@page { size: ${receipt ? `${rw}mm auto` : opts.landscape ? "A4 landscape" : "A4"}; margin: ${receipt ? "2mm 3mm" : "14mm 12mm"}; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Tahoma, Arial, sans-serif; color: #1d232b; font-size: ${receipt ? (rw === 58 ? "10px" : "11.5px") : "11.5px"}; margin: 0; }${receipt ? " body { color: #000; } .muted { color: #000 !important; } h1 { color: #000 !important; }" : ""}
h1 { font-size: ${receipt ? "14px" : "22px"}; margin: 0 0 4px; color: ${ctx.accent}; font-weight: 600; }
h2 { font-size: 13px; margin: 18px 0 6px; }
table { width: 100%; border-collapse: collapse; }
th { text-align: start; font-weight: 600; font-size: 10.5px; color: #4a5562; border-bottom: 1.5px solid ${ctx.accent}; padding: 6px 6px; }
td { padding: 5px 6px; border-bottom: 1px solid #e1e5ea; vertical-align: top; }
.num { text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
.muted { color: #66717d; }
.head { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 18px; }
.box { border: 1px solid #d5dbe2; border-radius: 3px; padding: 10px 12px; min-width: 240px; }
.totals { width: 300px; margin-inline-start: auto; margin-top: 12px; }
.totals td { border: none; padding: 3px 6px; }
.totals tr.grand td { border-top: 1.5px solid ${ctx.accent}; font-weight: 700; font-size: 13px; }
.legal { margin-top: 26px; font-size: 9.5px; color: #66717d; border-top: 1px solid #e1e5ea; padding-top: 8px; }
.logo { max-height: 56px; max-width: 160px; margin-bottom: 6px; }
.badge { display: inline-block; padding: 2px 8px; border: 1px solid ${ctx.accent}; color: ${ctx.accent}; border-radius: 3px; font-size: 10px; text-transform: uppercase; letter-spacing: .05em; }
.receipt { width: 100%; }
.receipt td, .receipt th { padding: 2px 0; border: none; }
.center { text-align: center; }
hr { border: none; border-top: 1px dashed #999; margin: 6px 0; }
</style></head><body>${body}</body></html>`;
}

export function companyBlock(ctx: DocContext): string {
  const c = ctx.company ?? {};
  const ids = [
    c.rc ? `${tr(ctx, "doc.rc")}: ${esc(c.rc)}` : "",
    c.nif ? `${tr(ctx, "doc.nif")}: ${esc(c.nif)}` : "",
    c.nis ? `${tr(ctx, "doc.nis")}: ${esc(c.nis)}` : "",
    c.ai ? `${tr(ctx, "doc.ai")}: ${esc(c.ai)}` : "",
  ].filter(Boolean);
  const logo = typeof c.logo === "string" && c.logo.startsWith("data:image/") ? `<img class="logo" src="${esc(c.logo)}" alt="">` : "";
  return `<div>${logo}<div style="font-size:15px;font-weight:600">${esc(c.name)}</div>
    ${c.legalForm ? `<div class="muted">${esc(c.legalForm)}${c.capital ? ` — ${tr(ctx, "doc.capital")} ${money(ctx, Number(c.capital))}` : ""}</div>` : ""}
    <div class="muted">${esc(c.address)}${c.city ? `, ${esc(c.city)}` : ""}</div>
    <div class="muted">${[c.phone, c.email, c.website].filter(Boolean).map(esc).join(" · ")}</div>
    ${ids.length ? `<div class="muted" style="margin-top:4px">${ids.join(" · ")}</div>` : ""}</div>`;
}

export function legalFooter(ctx: DocContext, extra = ""): string {
  const c = ctx.company ?? {};
  const bank = c.bankAccount ? `${tr(ctx, "doc.bank")}: ${esc(c.bankAccount)}` : "";
  return `<div class="legal">${[extra, esc(ctx.legalMentions), bank, esc(ctx.footer)].filter(Boolean).join("<br>")}</div>`;
}

export interface InvoiceDocData {
  invoice: Record<string, any>;
  customer: Record<string, any> | null;
  lines: Record<string, any>[];
  payments: Record<string, any>[];
  taxBreakdown: { rateBp: number; base: number; tax: number }[];
}

export function invoiceHtml(ctx: DocContext, data: InvoiceDocData): string {
  const inv = data.invoice;
  const kindLabel = tr(ctx, `doc.kind.${inv.kind}`);
  const number = inv.number ?? tr(ctx, "doc.draft");
  const cust = data.customer ?? {};
  const custIds = [
    cust.rc ? `${tr(ctx, "doc.rc")}: ${esc(cust.rc)}` : "",
    cust.nif ? `${tr(ctx, "doc.nif")}: ${esc(cust.nif)}` : "",
    cust.nis ? `${tr(ctx, "doc.nis")}: ${esc(cust.nis)}` : "",
    cust.ai ? `${tr(ctx, "doc.ai")}: ${esc(cust.ai)}` : "",
  ].filter(Boolean);
  const rows = data.lines
    .map(
      (l, i) => `<tr><td>${i + 1}</td><td>${esc(l.description)}</td><td class="num">${esc(formatNumber(l.quantity, ctx.locale, 3))}</td>
      <td class="num">${money(ctx, l.unitPrice)}</td><td class="num">${l.discountBp ? esc(formatNumber(l.discountBp / 100, ctx.locale)) + " %" : ""}</td>
      <td class="num">${esc(formatNumber(l.taxRate / 100, ctx.locale))} %</td><td class="num">${money(ctx, l.net)}</td></tr>`,
    )
    .join("");
  const taxes = data.taxBreakdown
    .map((b) => `<tr><td>${tr(ctx, "doc.vat")} ${esc(formatNumber(b.rateBp / 100, ctx.locale))} % (${tr(ctx, "doc.base")} ${money(ctx, b.base)})</td><td class="num">${money(ctx, b.tax)}</td></tr>`)
    .join("");
  const paid = Number(inv.paid ?? 0);
  const body = `
  <div class="head">${companyBlock(ctx)}
    <div style="text-align:end"><h1>${esc(kindLabel)}</h1><div style="font-size:14px;font-weight:600">${esc(number)}</div>
      ${inv.status === "draft" ? `<span class="badge">${tr(ctx, "doc.draft")}</span>` : ""}
      ${inv.status === "cancelled" ? `<span class="badge">${tr(ctx, "doc.cancelled")}</span>` : ""}
      <div class="muted" style="margin-top:6px">${tr(ctx, "doc.date")}: ${date(ctx, inv.date)}</div>
      ${inv.dueDate ? `<div class="muted">${tr(ctx, inv.kind === "quote" ? "doc.validUntil" : "doc.dueDate")}: ${date(ctx, inv.dueDate)}</div>` : ""}
      <div class="muted">${tr(ctx, "doc.paymentMethod")}: ${esc(tr(ctx, `opt.paymentMethod.${inv.paymentMethod}`))}</div>
    </div></div>
  <div class="head"><div></div><div class="box"><div class="muted" style="font-size:10px;text-transform:uppercase">${tr(ctx, "doc.customer")}</div>
    <div style="font-size:13px;font-weight:600">${esc(cust.name)}</div>${cust.contactName ? `<div>${esc(cust.contactName)}</div>` : ""}
    <div class="muted">${esc(cust.address)}${cust.city ? `, ${esc(cust.city)}` : ""}</div>
    ${custIds.length ? `<div class="muted">${custIds.join(" · ")}</div>` : ""}</div></div>
  <table><thead><tr><th>#</th><th>${tr(ctx, "doc.description")}</th><th class="num">${tr(ctx, "doc.qty")}</th><th class="num">${tr(ctx, "doc.unitPrice")}</th>
    <th class="num">${tr(ctx, "doc.discount")}</th><th class="num">${tr(ctx, "doc.vat")}</th><th class="num">${tr(ctx, "doc.amountHt")}</th></tr></thead><tbody>${rows}</tbody></table>
  <table class="totals"><tbody>
    <tr><td>${tr(ctx, "doc.totalHt")}</td><td class="num">${money(ctx, inv.subtotal)}</td></tr>${taxes}
    ${inv.stampDuty ? `<tr><td>${tr(ctx, "doc.stampDuty")}</td><td class="num">${money(ctx, inv.stampDuty)}</td></tr>` : ""}
    <tr class="grand"><td>${tr(ctx, "doc.totalTtc")}</td><td class="num">${money(ctx, inv.total)}</td></tr>
    ${paid > 0 ? `<tr><td>${tr(ctx, "doc.paid")}</td><td class="num">${money(ctx, paid)}</td></tr><tr><td>${tr(ctx, "doc.remaining")}</td><td class="num">${money(ctx, inv.total - paid)}</td></tr>` : ""}
  </tbody></table>
  ${inv.kind !== "quote" ? `<p style="margin-top:10px">${tr(ctx, `doc.amountInWords.${inv.kind}`)} <strong>${esc(amountInWords(inv.total, ctx.currency, ctx.locale))}</strong>.</p>` : ""}
  ${inv.notes ? `<h2>${tr(ctx, "doc.notes")}</h2><div>${esc(inv.notes).replace(/\n/g, "<br>")}</div>` : ""}
  ${inv.terms ? `<h2>${tr(ctx, "doc.terms")}</h2><div>${esc(inv.terms).replace(/\n/g, "<br>")}</div>` : ""}
  ${legalFooter(ctx)}`;
  return shell(ctx, `${kindLabel} ${number}`, body);
}

export function receiptHtml(ctx: DocContext, data: { sale: Record<string, any>; lines: Record<string, any>[] }): string {
  const s = data.sale;
  const c = ctx.company ?? {};
  const lines = data.lines
    .map(
      (l) => `<tr><td colspan="2">${esc(l.name)}</td></tr><tr><td class="muted">${esc(formatNumber(l.quantity, ctx.locale, 3))} × ${money(ctx, Math.round(l.total / (l.quantity || 1)))}${
        l.discountBp ? ` (-${esc(formatNumber(l.discountBp / 100, ctx.locale))} %)` : ""
      }</td><td class="num">${money(ctx, l.total)}</td></tr>`,
    )
    .join("");
  const body = `<div class="receipt"><div class="center"><h1>${esc(c.name)}</h1><div class="muted">${esc(c.address)} ${esc(c.city)}</div>
    <div class="muted">${esc(c.phone)}</div>${c.nif ? `<div class="muted">${tr(ctx, "doc.nif")}: ${esc(c.nif)}</div>` : ""}</div><hr>
    <div>${s.refundOf ? tr(ctx, "doc.refund") : tr(ctx, "doc.ticket")} ${esc(s.reference)}</div>
    <div class="muted">${esc(new Date(s.createdAt ?? s.created_at).toLocaleString(ctx.locale === "ar" ? "ar-DZ" : ctx.locale === "en" ? "en-GB" : "fr-DZ"))} — ${esc(s.userName)}</div><hr>
    <table>${lines}</table><hr>
    <table><tr><td>${tr(ctx, "doc.totalHt")}</td><td class="num">${money(ctx, s.subtotal)}</td></tr>
    <tr><td>${tr(ctx, "doc.vat")}</td><td class="num">${money(ctx, s.tax)}</td></tr>
    <tr><td><strong>${tr(ctx, "doc.totalTtc")}</strong></td><td class="num"><strong>${money(ctx, s.total)}</strong></td></tr>
    <tr><td>${esc(tr(ctx, `opt.paymentMethod.${s.paymentMethod ?? s.payment_method}`))}</td><td class="num">${money(ctx, s.amountPaid ?? s.amount_paid)}</td></tr>
    ${Number(s.change) > 0 ? `<tr><td>${tr(ctx, "doc.change")}</td><td class="num">${money(ctx, s.change)}</td></tr>` : ""}</table><hr>
    <div class="center muted">${esc(ctx.footer) || tr(ctx, "doc.thanks")}</div></div>`;
  return shell(ctx, s.reference, body, { pageSize: "receipt" });
}

export function payslipHtml(ctx: DocContext, data: { run: Record<string, any>; slip: Record<string, any>; employee: Record<string, any> }): string {
  const { run, slip, employee: e } = data;
  const row = (label: string, base: string, gain: number | null, ded: number | null) =>
    `<tr><td>${label}</td><td class="num">${base}</td><td class="num">${gain !== null ? money(ctx, gain) : ""}</td><td class="num">${ded !== null ? money(ctx, ded) : ""}</td></tr>`;
  const rules = typeof run.rules === "string" ? JSON.parse(run.rules) : run.rules;
  const body = `<div class="head">${companyBlock(ctx)}<div style="text-align:end"><h1>${tr(ctx, "doc.payslip")}</h1>
    <div style="font-size:14px;font-weight:600">${esc(run.period)}</div></div></div>
  <div class="head"><div class="box"><div style="font-weight:600">${esc(e.lastName)} ${esc(e.firstName)}</div>
    <div class="muted">${tr(ctx, "field.matricule")}: ${esc(e.matricule)} · ${esc(e.position)}</div>
    <div class="muted">${tr(ctx, "field.nss")}: ${esc(e.nss)} · ${tr(ctx, "field.hireDate")}: ${date(ctx, e.hireDate)}</div></div>
    <div class="box"><div class="muted">${tr(ctx, "payroll.absenceDays")}: ${esc(formatNumber(slip.absenceDays, ctx.locale))}</div>
    <div class="muted">${tr(ctx, "payroll.workingDays")}: ${esc(rules?.workingDaysPerMonth ?? "")}</div></div></div>
  <table><thead><tr><th>${tr(ctx, "doc.item")}</th><th class="num">${tr(ctx, "doc.base")}</th><th class="num">${tr(ctx, "doc.gain")}</th><th class="num">${tr(ctx, "doc.deduction")}</th></tr></thead><tbody>
    ${row(tr(ctx, "field.baseSalary"), money(ctx, slip.baseSalary), slip.baseEarned, null)}
    ${slip.cotisableBonus ? row(tr(ctx, "field.cotisableBonus"), "", slip.cotisableBonus, null) : ""}
    ${row(tr(ctx, "payroll.socialEmployee") + ` (${esc(formatNumber((rules?.employeeSocialBp ?? 0) / 100, ctx.locale))} %)`, money(ctx, slip.baseEarned + slip.cotisableBonus), null, slip.employeeSocial)}
    ${slip.nonCotisableAllowance ? row(tr(ctx, "field.nonCotisableAllowance"), "", slip.nonCotisableAllowance, null) : ""}
    ${row(tr(ctx, "payroll.incomeTax"), money(ctx, slip.taxable), null, slip.incomeTax)}
  </tbody></table>
  <table class="totals"><tbody>
    <tr><td>${tr(ctx, "payroll.gross")}</td><td class="num">${money(ctx, slip.gross)}</td></tr>
    <tr><td>${tr(ctx, "payroll.deductions")}</td><td class="num">${money(ctx, slip.employeeSocial + slip.incomeTax)}</td></tr>
    <tr class="grand"><td>${tr(ctx, "payroll.net")}</td><td class="num">${money(ctx, slip.net)}</td></tr>
    <tr><td class="muted">${tr(ctx, "payroll.socialEmployer")}</td><td class="num muted">${money(ctx, slip.employerSocial)}</td></tr>
  </tbody></table>
  ${legalFooter(ctx, tr(ctx, "doc.payslipNotice"))}`;
  return shell(ctx, `${tr(ctx, "doc.payslip")} ${run.period}`, body);
}

export interface TableColumn {
  key: string;
  label: string;
  type?: "text" | "money" | "number" | "date" | "percent";
}

export function formatCell(ctx: DocContext, value: unknown, type: TableColumn["type"]): string {
  if (value === null || value === undefined || value === "") return "";
  switch (type) {
    case "money":
      return formatMoney(Number(value), ctx.currency, ctx.locale);
    case "number":
      return formatNumber(Number(value), ctx.locale, 3);
    case "percent":
      return `${formatNumber(Number(value) / 100, ctx.locale)} %`;
    case "date":
      return formatDate(String(value), ctx.locale, ctx.dateFormat);
    default:
      return typeof value === "boolean" ? (value ? "✓" : "") : String(value);
  }
}

export function tableHtml(ctx: DocContext, title: string, subtitle: string, columns: TableColumn[], rows: Record<string, unknown>[]): string {
  const head = columns.map((c) => `<th class="${c.type && c.type !== "text" && c.type !== "date" ? "num" : ""}">${esc(c.label)}</th>`).join("");
  const body = rows
    .map(
      (r) =>
        `<tr>${columns.map((c) => `<td class="${c.type && c.type !== "text" && c.type !== "date" ? "num" : ""}">${esc(formatCell(ctx, r[c.key], c.type))}</td>`).join("")}</tr>`,
    )
    .join("");
  const c = ctx.company ?? {};
  return shell(
    ctx,
    title,
    `<div class="head"><div><h1>${esc(title)}</h1><div class="muted">${esc(subtitle)}</div></div>
     <div class="muted" style="text-align:end">${esc(c.name)}<br>${esc(new Date().toLocaleString())}</div></div>
     <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
     <p class="muted">${esc(tr(ctx, "doc.rowCount", { count: rows.length }))}</p>`,
    { landscape: columns.length > 7 },
  );
}

/** RFC 4180 CSV with BOM (Excel friendly). Semicolon separator for locales using a decimal comma. */
export function toCsv(ctx: DocContext, columns: TableColumn[], rows: Record<string, unknown>[]): string {
  const sep = ctx.locale === "en" ? "," : ";";
  const quote = (v: string) => (/[";,\n\r]/.test(v) || v.startsWith(" ") ? `"${v.replace(/"/g, '""')}"` : v);
  const plain = (v: unknown, type: TableColumn["type"]): string => {
    if (v === null || v === undefined) return "";
    if (type === "money") {
      const s = (Number(v) / 100).toFixed(2);
      return sep === ";" ? s.replace(".", ",") : s;
    }
    if (type === "percent") return String(Number(v) / 100);
    if (typeof v === "boolean") return v ? "1" : "0";
    const s = String(v);
    // Neutralise spreadsheet formula injection.
    return /^[=+\-@\t\r]/.test(s) && type !== "number" ? `'${s}` : s;
  };
  const lines = [columns.map((c) => quote(c.label)).join(sep)];
  for (const r of rows) lines.push(columns.map((c) => quote(plain(r[c.key], c.type))).join(sep));
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/** A short test page to check a printer (receipt width when `receiptWidthMm` is given). */
export function testPageHtml(ctx: DocContext, receiptWidthMm: number | null): string {
  const c = ctx.company ?? {};
  const now = new Date().toLocaleString(ctx.locale === "ar" ? "ar-DZ" : ctx.locale === "en" ? "en-GB" : "fr-DZ");
  if (receiptWidthMm) {
    const body = `<div class="receipt"><div class="center"><h1>${esc(c.name) || "Solvaryn"}</h1><div>${tr(ctx, "printers.testTitle")}</div><div class="muted">${esc(now)}</div></div><hr>
      <table><tr><td>${tr(ctx, "printers.testWidth")}</td><td class="num">${receiptWidthMm} mm</td></tr><tr><td>0123456789</td><td class="num">${money(ctx, 123456)}</td></tr></table><hr>
      <div class="center">${tr(ctx, "printers.testOk")}</div></div>`;
    return shell({ ...ctx, receiptWidthMm }, "test", body, { pageSize: "receipt" });
  }
  return shell(ctx, "test", `<h1>${esc(c.name) || "Solvaryn"}</h1><p>${tr(ctx, "printers.testTitle")} — ${esc(now)}</p><p>${tr(ctx, "printers.testOk")}</p>`);
}
