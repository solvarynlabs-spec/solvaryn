/**
 * Printable health documents: prescription (ordonnance), medical certificate,
 * lab report and care receipt. All dynamic text is escaped.
 */
import { formatNumber } from "../../../shared/calc";
import { companyBlock, date, esc, legalFooter, money, shell, tr, type DocContext } from "./documents";

type Row = Record<string, any>;

function age(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null;
  const b = new Date(birthDate);
  if (Number.isNaN(b.getTime())) return null;
  const now = new Date();
  let a = now.getFullYear() - b.getFullYear();
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--;
  return a;
}

function patientBox(ctx: DocContext, p: Row | null | undefined): string {
  if (!p) return "";
  const years = age(p.birthDate);
  const details = [
    p.fileNumber ? `${tr(ctx, "field.fileNumber")} : ${esc(p.fileNumber)}` : "",
    years !== null ? tr(ctx, "doc.health.age", { age: years }) : "",
    p.gender ? tr(ctx, `opt.gender.${p.gender}`) : "",
  ].filter(Boolean);
  return `<div class="box"><div class="muted" style="font-size:10px;text-transform:uppercase;letter-spacing:.06em">${tr(ctx, "doc.health.patient")}</div>
    <div style="font-size:14px;font-weight:600;margin-top:2px">${esc(p.lastName)} ${esc(p.firstName)}</div>
    <div class="muted">${details.join(" · ")}</div></div>`;
}

function practitionerLine(ctx: DocContext, pr: Row | null | undefined): string {
  if (!pr) return "";
  return `<div style="margin-top:6px"><div style="font-weight:600">${esc(pr.name)}</div>
    ${pr.specialty ? `<div class="muted">${esc(pr.specialty)}</div>` : ""}
    ${pr.orderNumber ? `<div class="muted">${tr(ctx, "field.orderNumber")} : ${esc(pr.orderNumber)}</div>` : ""}</div>`;
}

function signature(ctx: DocContext): string {
  return `<div style="display:flex;justify-content:flex-end;margin-top:40px"><div style="width:220px;text-align:center;border-top:1px solid #9aa4ae;padding-top:6px" class="muted">
    ${tr(ctx, "doc.health.signature")}</div></div>`;
}

function place(ctx: DocContext, iso: string): string {
  const city = ctx.company?.city ? `${esc(ctx.company.city)}, ` : "";
  return `<div class="muted" style="text-align:end;margin:10px 0 18px">${city}${tr(ctx, "doc.health.on", { date: date(ctx, iso) })}</div>`;
}

const cross = (accent: string) =>
  `<svg width="26" height="26" viewBox="0 0 24 24" style="vertical-align:-6px;margin-inline-end:8px"><rect x="9" y="2" width="6" height="20" rx="1.5" fill="${accent}"/><rect x="2" y="9" width="20" height="6" rx="1.5" fill="${accent}"/></svg>`;

export function prescriptionHtml(ctx: DocContext, data: { rx: Row; patient: Row | null; practitioner: Row | null }): string {
  const items = String(data.rx.items ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const body = `<div class="head">${companyBlock(ctx)}${practitionerLine(ctx, data.practitioner)}</div>
  ${place(ctx, data.rx.date)}
  <h1 style="text-align:center;letter-spacing:.12em;margin:6px 0 18px">${cross(ctx.accent)}${tr(ctx, "doc.health.prescription")}</h1>
  ${patientBox(ctx, data.patient)}
  <ol style="margin:22px 0 0;padding-inline-start:22px;font-size:13px;line-height:1.55">
    ${items.map((l) => `<li style="margin-bottom:10px;padding-bottom:8px;border-bottom:1px dotted #d5dbe2">${esc(l)}</li>`).join("")}
  </ol>
  ${data.rx.advice ? `<h2>${tr(ctx, "field.advice")}</h2><div style="white-space:pre-wrap">${esc(data.rx.advice)}</div>` : ""}
  ${signature(ctx)}
  ${legalFooter(ctx)}`;
  return shell(ctx, tr(ctx, "doc.health.prescription"), body);
}

export function certificateHtml(ctx: DocContext, data: { cert: Row; patient: Row | null; practitioner: Row | null }): string {
  const c = data.cert;
  const p = data.patient ?? {};
  const name = `${esc(p.lastName ?? "")} ${esc(p.firstName ?? "")}`;
  const born = p.birthDate ? tr(ctx, "doc.health.bornOn", { date: date(ctx, p.birthDate) }) : "";
  const params = { name, born, days: c.restDays ?? 0, start: date(ctx, c.startDate ?? c.date) };
  const text = tr(ctx, `doc.health.cert.${c.kind}`, params);
  const body = `<div class="head">${companyBlock(ctx)}${practitionerLine(ctx, data.practitioner)}</div>
  ${place(ctx, c.date)}
  <h1 style="text-align:center;letter-spacing:.1em;margin:10px 0 26px">${tr(ctx, "doc.health.certificate")}</h1>
  <p style="font-size:13.5px;line-height:1.8">${tr(ctx, "doc.health.certIntro")}</p>
  <p style="font-size:13.5px;line-height:1.8">${text}</p>
  ${c.details ? `<p style="font-size:13px;line-height:1.7;white-space:pre-wrap">${esc(c.details)}</p>` : ""}
  <p style="font-size:13px;line-height:1.8;margin-top:18px">${tr(ctx, "doc.health.certOutro")}</p>
  ${signature(ctx)}
  ${legalFooter(ctx)}`;
  return shell(ctx, tr(ctx, "doc.health.certificate"), body);
}

export function labReportHtml(ctx: DocContext, data: { request: Row; patient: Row | null; results: Row[] }): string {
  const { request: r } = data;
  const sections = new Map<string, Row[]>();
  for (const res of data.results) {
    const list = sections.get(res.section) ?? [];
    list.push(res);
    sections.set(res.section, list);
  }
  const range = (x: Row) => {
    if (x.refText) return esc(x.refText);
    const lo = x.refLow !== null && x.refLow !== undefined ? esc(formatNumber(x.refLow, ctx.locale)) : "";
    const hi = x.refHigh !== null && x.refHigh !== undefined ? esc(formatNumber(x.refHigh, ctx.locale)) : "";
    return lo && hi ? `${lo} – ${hi}` : lo ? `≥ ${lo}` : hi ? `≤ ${hi}` : "";
  };
  const flag = (f: string | null) =>
    f === "high" ? `<b style="color:#b42318">▲ ${tr(ctx, "opt.flag.high")}</b>` : f === "low" ? `<b style="color:#1f5fb4">▼ ${tr(ctx, "opt.flag.low")}</b>` : f === "abnormal" ? `<b style="color:#b42318">${tr(ctx, "opt.flag.abnormal")}</b>` : "";
  const tables = [...sections.entries()]
    .map(
      ([section, rows]) => `<h2 style="color:${ctx.accent};text-transform:uppercase;letter-spacing:.06em;font-size:11.5px">${tr(ctx, `opt.section.${section}`)}</h2>
      <table><thead><tr><th>${tr(ctx, "doc.health.test")}</th><th class="num">${tr(ctx, "doc.health.result")}</th><th>${tr(ctx, "field.unit")}</th><th>${tr(ctx, "doc.health.reference")}</th><th></th></tr></thead><tbody>
      ${rows
        .map(
          (x) => `<tr><td>${esc(x.name)}${x.comment ? `<div class="muted" style="font-size:10px">${esc(x.comment)}</div>` : ""}</td>
          <td class="num" style="font-weight:${x.flag === "high" || x.flag === "low" ? 700 : 500}">${esc(x.value ?? "")}</td>
          <td class="muted">${esc(x.unit ?? "")}</td><td class="muted">${range(x)}</td><td>${flag(x.flag)}</td></tr>`,
        )
        .join("")}</tbody></table>`,
    )
    .join("");
  const status = r.status === "validated" || r.status === "delivered" ? `<span class="badge">${tr(ctx, "doc.health.validated")}</span>` : `<span class="badge" style="border-color:#a35c06;color:#a35c06">${tr(ctx, "doc.health.provisional")}</span>`;
  const body = `<div class="head">${companyBlock(ctx)}<div style="text-align:end"><h1>${tr(ctx, "doc.health.labReport")}</h1>
    <div style="font-size:14px;font-weight:600">${esc(r.reference)}</div><div class="muted">${date(ctx, r.date)}</div><div style="margin-top:6px">${status}</div></div></div>
  <div class="head">${patientBox(ctx, data.patient)}<div class="box">
    <div class="muted">${tr(ctx, "field.prescriber")} : ${esc(r.prescriber ?? "—")}</div>
    ${r.validatedAt ? `<div class="muted">${tr(ctx, "doc.health.validatedOn", { date: date(ctx, String(r.validatedAt).slice(0, 10)) })}</div>` : ""}</div></div>
  ${tables}
  ${signature(ctx)}
  ${legalFooter(ctx, tr(ctx, "doc.health.labNotice"))}`;
  return shell(ctx, `${tr(ctx, "doc.health.labReport")} ${r.reference ?? ""}`, body);
}

export function careReceiptHtml(
  ctx: DocContext,
  data: { reference: string; date: string; patientName: string; lines: { label: string; amount: number }[]; total: number; paid: number; method?: string | null },
): string {
  const body = `<div class="head">${companyBlock(ctx)}<div style="text-align:end"><h1>${tr(ctx, "doc.health.receipt")}</h1>
    <div style="font-weight:600">${esc(data.reference)}</div><div class="muted">${date(ctx, data.date)}</div></div></div>
  <div class="box" style="margin-bottom:14px"><div class="muted">${tr(ctx, "doc.health.receivedFrom")}</div><div style="font-size:14px;font-weight:600">${esc(data.patientName)}</div></div>
  <table><thead><tr><th>${tr(ctx, "doc.health.act")}</th><th class="num">${tr(ctx, "doc.amount")}</th></tr></thead><tbody>
    ${data.lines.map((l) => `<tr><td>${esc(l.label)}</td><td class="num">${money(ctx, l.amount)}</td></tr>`).join("")}
  </tbody></table>
  <table class="totals"><tbody>
    <tr><td>${tr(ctx, "doc.total")}</td><td class="num">${money(ctx, data.total)}</td></tr>
    <tr class="grand"><td>${tr(ctx, "field.paid")}</td><td class="num">${money(ctx, data.paid)}</td></tr>
    ${data.total - data.paid > 0 ? `<tr><td class="muted">${tr(ctx, "field.due")}</td><td class="num muted">${money(ctx, data.total - data.paid)}</td></tr>` : ""}
    ${data.method ? `<tr><td class="muted">${tr(ctx, "field.paymentMethod")}</td><td class="num muted">${tr(ctx, `opt.paymentMethod.${data.method}`)}</td></tr>` : ""}
  </tbody></table>
  ${signature(ctx)}
  ${legalFooter(ctx)}`;
  return shell(ctx, tr(ctx, "doc.health.receipt"), body);
}
