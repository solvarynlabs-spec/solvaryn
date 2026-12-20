/**
 * Pure business calculations. Amounts are integers in minor units (centimes).
 * Rates are integers in basis points (1900 = 19 %).
 */

export interface LineInput {
  quantity: number;
  unitPrice: number; // minor units, excluding tax
  discountBp?: number; // basis points
  taxRateBp: number;
}

export interface LineTotals {
  gross: number;
  discount: number;
  net: number;
  tax: number;
  total: number;
}

export function roundMinor(value: number): number {
  // Round half away from zero, avoiding floating noise.
  return Math.sign(value) * Math.round(Math.abs(value) + Number.EPSILON);
}

export function computeLine(line: LineInput): LineTotals {
  const gross = roundMinor(line.quantity * line.unitPrice);
  const discount = roundMinor((gross * (line.discountBp ?? 0)) / 10000);
  const net = gross - discount;
  const tax = roundMinor((net * line.taxRateBp) / 10000);
  return { gross, discount, net, tax, total: net + tax };
}

export interface StampDutyRule {
  enabled: boolean;
  rateBp: number;
  min: number; // minor units
  max: number; // minor units, 0 = no cap
}

export interface DocumentTotals {
  subtotal: number;
  discount: number;
  tax: number;
  taxBreakdown: { rateBp: number; base: number; tax: number }[];
  stampDuty: number;
  total: number;
}

/**
 * Totals of a commercial document. The stamp duty (droit de timbre) applies
 * only to cash-settled documents when the rule is enabled.
 */
export function computeDocument(
  lines: LineInput[],
  options: { cashPayment: boolean; stamp: StampDutyRule },
): DocumentTotals {
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  const breakdown = new Map<number, { base: number; tax: number }>();
  for (const line of lines) {
    const t = computeLine(line);
    subtotal += t.net;
    discount += t.discount;
    tax += t.tax;
    const entry = breakdown.get(line.taxRateBp) ?? { base: 0, tax: 0 };
    entry.base += t.net;
    entry.tax += t.tax;
    breakdown.set(line.taxRateBp, entry);
  }
  const ttc = subtotal + tax;
  const stampDuty = options.cashPayment ? computeStampDuty(ttc, options.stamp) : 0;
  return {
    subtotal,
    discount,
    tax,
    taxBreakdown: [...breakdown.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([rateBp, v]) => ({ rateBp, base: v.base, tax: v.tax })),
    stampDuty,
    total: ttc + stampDuty,
  };
}

export function computeStampDuty(amount: number, rule: StampDutyRule): number {
  if (!rule.enabled || amount <= 0) return 0;
  let duty = roundMinor((amount * rule.rateBp) / 10000);
  if (duty < rule.min) duty = rule.min;
  if (rule.max > 0 && duty > rule.max) duty = rule.max;
  return duty;
}

/* ------------------------------------------------------------------ */
/* Payroll                                                             */
/* ------------------------------------------------------------------ */

export interface TaxBracket {
  /** Lower bound of the bracket, minor units per month (inclusive). */
  from: number;
  rateBp: number;
}

export interface PayrollRules {
  employeeSocialBp: number; // CNAS employee share
  employerSocialBp: number; // CNAS employer share
  brackets: TaxBracket[]; // monthly scale, ascending
  abatementBp: number; // abatement on computed tax
  abatementMin: number;
  abatementMax: number;
  exemptionThreshold: number; // taxable income at or below → no tax
  smoothingCeiling: number; // between threshold and ceiling, smoothing formula applies
  smoothingEnabled: boolean;
  workingDaysPerMonth: number;
}

/**
 * Default rules for Algeria (monthly IRG scale effective 2022). They are
 * configuration, not legal advice: an accountant must validate them.
 */
export const DEFAULT_PAYROLL_RULES: PayrollRules = {
  employeeSocialBp: 900,
  employerSocialBp: 2600,
  brackets: [
    { from: 0, rateBp: 0 },
    { from: 2000000, rateBp: 2300 },
    { from: 4000000, rateBp: 2700 },
    { from: 8000000, rateBp: 3000 },
    { from: 16000000, rateBp: 3300 },
    { from: 32000000, rateBp: 3500 },
  ],
  abatementBp: 4000,
  abatementMin: 100000,
  abatementMax: 150000,
  exemptionThreshold: 3000000,
  smoothingCeiling: 3500000,
  smoothingEnabled: true,
  workingDaysPerMonth: 22,
};

export function progressiveTax(taxable: number, brackets: TaxBracket[]): number {
  const sorted = [...brackets].sort((a, b) => a.from - b.from);
  let tax = 0;
  for (let i = 0; i < sorted.length; i++) {
    const lower = sorted[i].from;
    const upper = i + 1 < sorted.length ? sorted[i + 1].from : Infinity;
    if (taxable <= lower) break;
    const slice = Math.min(taxable, upper) - lower;
    tax += (slice * sorted[i].rateBp) / 10000;
  }
  return roundMinor(tax);
}

/** Monthly income tax after abatement, exemption and smoothing. */
export function incomeTax(taxable: number, rules: PayrollRules): number {
  if (taxable <= rules.exemptionThreshold) return 0;
  const raw = progressiveTax(taxable, rules.brackets);
  let abatement = roundMinor((raw * rules.abatementBp) / 10000);
  abatement = Math.max(rules.abatementMin, Math.min(rules.abatementMax, abatement));
  let tax = Math.max(0, raw - abatement);
  if (rules.smoothingEnabled && taxable < rules.smoothingCeiling) {
    // Official smoothing: IRG × 137/51 − 27 925/8 (expressed in DZD).
    const smoothed = (tax * 137) / 51 - (27925 / 8) * 100;
    tax = Math.max(0, roundMinor(smoothed));
  }
  return tax;
}

export interface PayslipInput {
  baseSalary: number;
  cotisableBonus: number;
  nonCotisableAllowance: number;
  daysWorked: number;
  absenceDays: number;
}

export interface PayslipResult {
  baseEarned: number;
  gross: number;
  socialBase: number;
  employeeSocial: number;
  taxable: number;
  incomeTax: number;
  net: number;
  employerSocial: number;
  employerCost: number;
}

export function computePayslip(input: PayslipInput, rules: PayrollRules): PayslipResult {
  const days = rules.workingDaysPerMonth;
  const absence = Math.max(0, Math.min(days, input.absenceDays));
  const baseEarned = roundMinor((input.baseSalary * (days - absence)) / days);
  const socialBase = baseEarned + input.cotisableBonus;
  const employeeSocial = roundMinor((socialBase * rules.employeeSocialBp) / 10000);
  const gross = socialBase + input.nonCotisableAllowance;
  const taxable = gross - employeeSocial;
  const tax = incomeTax(taxable, rules);
  const net = gross - employeeSocial - tax;
  const employerSocial = roundMinor((socialBase * rules.employerSocialBp) / 10000);
  return {
    baseEarned,
    gross,
    socialBase,
    employeeSocial,
    taxable,
    incomeTax: tax,
    net,
    employerSocial,
    employerCost: gross + employerSocial,
  };
}

/* ------------------------------------------------------------------ */
/* Leave                                                               */
/* ------------------------------------------------------------------ */

/** Count working days between two ISO dates (inclusive), skipping the given weekend days (0=Sun…6=Sat). */
export function workingDaysBetween(start: string, end: string, weekend: number[] = [5, 6]): number {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 0;
  let count = 0;
  for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    if (!weekend.includes(d.getUTCDay())) count++;
  }
  return count;
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

export function toMinor(amount: number | string): number {
  const n = typeof amount === "string" ? Number(amount.replace(/\s/g, "").replace(",", ".")) : amount;
  if (!Number.isFinite(n)) return 0;
  return roundMinor(n * 100);
}

export function fromMinor(minor: number): number {
  return minor / 100;
}

export function intlLocale(locale: string): string {
  if (locale === "ar") return "ar-DZ";
  if (locale === "en") return "en-GB";
  return "fr-DZ";
}

export function formatMoney(minor: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(intlLocale(locale), {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency}`;
  }
}

export function formatNumber(value: number, locale: string, digits = 2): string {
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: digits }).format(value);
}

export function formatDate(iso: string | null | undefined, locale: string, dateFormat = "locale"): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (dateFormat === "iso") return d.toISOString().slice(0, 10);
  if (dateFormat === "dmy") {
    return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  }
  return new Intl.DateTimeFormat(intlLocale(locale), { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
