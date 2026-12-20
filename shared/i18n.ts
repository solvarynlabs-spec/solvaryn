import { fr } from "./messages/fr";
import { en } from "./messages/en";
import { ar } from "./messages/ar";

export type Locale = "fr" | "en" | "ar";
export type Dict = Record<string, string>;

const DICTS: Record<Locale, Dict> = { fr, en, ar };

export function localeDir(locale: Locale): "ltr" | "rtl" {
  return locale === "ar" ? "rtl" : "ltr";
}

/** Translate a key with `{param}` interpolation. Falls back to French, then to the key itself. */
export function translate(locale: Locale, key: string, params?: Record<string, unknown>): string {
  const template = DICTS[locale]?.[key] ?? fr[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => (params[name] === undefined ? `{${name}}` : String(params[name])));
}

export function hasKey(key: string): boolean {
  return key in fr;
}
