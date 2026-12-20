// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  computeDocument,
  computeLine,
  computePayslip,
  computeStampDuty,
  DEFAULT_PAYROLL_RULES,
  incomeTax,
  progressiveTax,
  toMinor,
  workingDaysBetween,
} from "./calc";
import { amountInWords, frenchNumber } from "./words";
import { resolveActiveModules } from "./modules";
import { canonicalJson } from "./license";

describe("lines and documents", () => {
  it("computes a line with discount and VAT", () => {
    expect(computeLine({ quantity: 3, unitPrice: 12550, discountBp: 500, taxRateBp: 1900 })).toEqual({
      gross: 37650,
      discount: 1883,
      net: 35767,
      tax: 6796,
      total: 42563,
    });
  });

  it("groups VAT by rate and applies the stamp duty only to cash payments", () => {
    const lines = [
      { quantity: 1, unitPrice: 100000, taxRateBp: 1900 },
      { quantity: 2, unitPrice: 50000, taxRateBp: 900 },
    ];
    const stamp = { enabled: true, rateBp: 100, min: 500, max: 1000000 };
    const card = computeDocument(lines, { cashPayment: false, stamp });
    expect(card.taxBreakdown).toEqual([
      { rateBp: 900, base: 100000, tax: 9000 },
      { rateBp: 1900, base: 100000, tax: 19000 },
    ]);
    expect(card.total).toBe(228000);
    const cash = computeDocument(lines, { cashPayment: true, stamp });
    expect(cash.stampDuty).toBe(2280);
    expect(cash.total).toBe(230280);
  });

  it("clamps the stamp duty", () => {
    const rule = { enabled: true, rateBp: 100, min: 500, max: 1000 };
    expect(computeStampDuty(1000, rule)).toBe(500);
    expect(computeStampDuty(10_000_000, rule)).toBe(1000);
    expect(computeStampDuty(10_000_000, { ...rule, enabled: false })).toBe(0);
  });

  it("parses user amounts", () => {
    expect(toMinor("1 234,56")).toBe(123456);
    expect(toMinor(0.1 + 0.2)).toBe(30);
    expect(toMinor("abc")).toBe(0);
  });
});

describe("Algerian payroll defaults", () => {
  const r = DEFAULT_PAYROLL_RULES;
  it("applies the progressive scale", () => {
    expect(progressiveTax(2000000, r.brackets)).toBe(0);
    // 40 000 DZD: (40 000 − 20 000) × 23 % = 4 600 DZD
    expect(progressiveTax(4000000, r.brackets)).toBe(460000);
    // 100 000 DZD: 4 600 + 40 000 × 27 % + 20 000 × 30 % = 21 400 DZD
    expect(progressiveTax(10000000, r.brackets)).toBe(2140000);
  });

  it("exempts low incomes and smooths between 30 000 and 35 000 DZD", () => {
    expect(incomeTax(3000000, r)).toBe(0);
    const at35 = incomeTax(3500000, r);
    const just = incomeTax(3499900, r);
    expect(Math.abs(at35 - just)).toBeLessThan(500);
    expect(incomeTax(3100000, r)).toBeGreaterThan(0);
    expect(incomeTax(3100000, r)).toBeLessThan(incomeTax(3400000, r));
  });

  it("caps the abatement at 1 500 DZD", () => {
    // 100 000 DZD taxable: 21 400 − 1 500 = 19 900 DZD
    expect(incomeTax(10000000, r)).toBe(1990000);
  });

  it("computes a full payslip", () => {
    const slip = computePayslip({ baseSalary: 6000000, cotisableBonus: 0, nonCotisableAllowance: 500000, absenceDays: 0, daysWorked: 22 }, r);
    expect(slip.employeeSocial).toBe(540000);
    expect(slip.taxable).toBe(5960000);
    expect(slip.net).toBe(slip.gross - slip.employeeSocial - slip.incomeTax);
    expect(slip.employerSocial).toBe(1560000);
  });

  it("prorates absences", () => {
    const slip = computePayslip({ baseSalary: 2200000, cotisableBonus: 0, nonCotisableAllowance: 0, absenceDays: 2, daysWorked: 20 }, r);
    expect(slip.baseEarned).toBe(2000000);
  });
});

describe("misc", () => {
  it("counts working days with a Friday/Saturday weekend", () => {
    expect(workingDaysBetween("2026-03-01", "2026-03-07")).toBe(5);
    expect(workingDaysBetween("2026-03-07", "2026-03-01")).toBe(0);
  });

  it("writes amounts in French words", () => {
    expect(frenchNumber(71)).toBe("soixante et onze");
    expect(frenchNumber(80)).toBe("quatre-vingts");
    expect(frenchNumber(200)).toBe("deux cents");
    expect(frenchNumber(1999)).toBe("mille neuf cent quatre-vingt-dix-neuf");
    expect(amountInWords(2163420, "DZD", "fr")).toBe("Vingt et un mille six cent trente-quatre dinars algériens et vingt centimes");
  });

  it("resolves module dependencies", () => {
    expect(resolveActiveModules(["core", "catalog", "stock", "pos"], ["stock", "pos"], [])).toEqual(["core"]);
    expect(resolveActiveModules(["core", "catalog", "stock", "pos"], ["catalog", "stock", "pos"], ["catalog"])).toEqual(["core"]);
    expect(resolveActiveModules(["core", "hr", "payroll"], ["hr", "payroll"], [])).toEqual(["core", "hr", "payroll"]);
  });

  it("produces canonical JSON independent of key order", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: null }] })).toBe(canonicalJson({ a: [2, { c: null, d: 1 }], b: 1 }));
  });
});
