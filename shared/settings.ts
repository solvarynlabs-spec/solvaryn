import { z } from "zod";
import { DEFAULT_PAYROLL_RULES } from "./calc";

export const LOCALES = ["fr", "en", "ar"] as const;
export type Locale = (typeof LOCALES)[number];

export const CURRENCIES = ["DZD", "EUR", "USD", "MAD", "TND", "GBP", "CAD", "CHF", "SAR", "AED"] as const;

const bracket = z.object({ from: z.number().int().min(0), rateBp: z.number().int().min(0).max(10000) });

export const settingsSchema = z.object({
  locale: z.enum(LOCALES),
  currency: z.string().regex(/^[A-Z]{3}$/),
  dateFormat: z.enum(["locale", "dmy", "iso"]),
  weekendDays: z.array(z.number().int().min(0).max(6)).max(3),
  autoLockMinutes: z.number().int().min(0).max(240),
  backupAuto: z.boolean(),
  backupIntervalHours: z.number().int().min(1).max(168),
  backupKeep: z.number().int().min(1).max(365),
  backupDir: z.string().max(400).nullable(),
  stampDuty: z.object({
    enabled: z.boolean(),
    rateBp: z.number().int().min(0).max(1000),
    min: z.number().int().min(0),
    max: z.number().int().min(0),
  }),
  invoicePrefix: z.string().max(10),
  quotePrefix: z.string().max(10),
  creditNotePrefix: z.string().max(10),
  posPrefix: z.string().max(10),
  paymentTermsDays: z.number().int().min(0).max(365),
  quoteValidityDays: z.number().int().min(0).max(365),
  documentFooter: z.string().max(1000),
  legalMentions: z.string().max(2000),
  allowNegativeStock: z.boolean(),
  /** Printers by Windows name; "" = ask with the print dialog. */
  receiptPrinter: z.string().max(200),
  receiptWidthMm: z.union([z.literal(58), z.literal(80)]),
  receiptAutoPrint: z.boolean(),
  documentPrinter: z.string().max(200),
  payroll: z.object({
    employeeSocialBp: z.number().int().min(0).max(10000),
    employerSocialBp: z.number().int().min(0).max(10000),
    brackets: z.array(bracket).min(1).max(20),
    abatementBp: z.number().int().min(0).max(10000),
    abatementMin: z.number().int().min(0),
    abatementMax: z.number().int().min(0),
    exemptionThreshold: z.number().int().min(0),
    smoothingCeiling: z.number().int().min(0),
    smoothingEnabled: z.boolean(),
    workingDaysPerMonth: z.number().int().min(1).max(31),
  }),
  updateUrl: z.string().url().or(z.literal("")),
  marketplaceUrl: z.string().url().or(z.literal("")),
  syncUrl: z.string().url().or(z.literal("")),
  syncEnabled: z.boolean(),
});

export type AppSettings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: AppSettings = {
  locale: "fr",
  currency: "DZD",
  dateFormat: "dmy",
  weekendDays: [5, 6],
  autoLockMinutes: 15,
  backupAuto: true,
  backupIntervalHours: 24,
  backupKeep: 14,
  backupDir: null,
  stampDuty: { enabled: true, rateBp: 100, min: 500, max: 1000000 },
  invoicePrefix: "FAC",
  quotePrefix: "DEV",
  creditNotePrefix: "AV",
  posPrefix: "TK",
  paymentTermsDays: 30,
  quoteValidityDays: 30,
  documentFooter: "",
  legalMentions: "",
  allowNegativeStock: false,
  receiptPrinter: "",
  receiptWidthMm: 80,
  receiptAutoPrint: false,
  documentPrinter: "",
  payroll: DEFAULT_PAYROLL_RULES,
  updateUrl: "",
  marketplaceUrl: "",
  syncUrl: "",
  syncEnabled: false,
};

/** Per-user preferences, stored on the user record. */
export const preferencesSchema = z.object({
  theme: z.enum(["light", "dark", "system"]).optional(),
  locale: z.enum(LOCALES).optional(),
  sidebarCollapsed: z.boolean().optional(),
  pageSize: z.number().int().min(10).max(200).optional(),
});

export type UserPreferences = z.infer<typeof preferencesSchema>;
