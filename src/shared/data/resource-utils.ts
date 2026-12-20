import { hasKey } from "@shared/i18n";
import { RESOURCES, type FieldDef, type ResourceId } from "@shared/resources";
import { toMinor } from "@shared/calc";
import { t } from "@/core/app-store";
import type { ColumnType } from "./DataTable";

/** Resource-specific label first (`field.products.name`), then the generic one (`field.name`). */
export function fieldLabel(resource: string, key: string): string {
  const specific = `field.${resource}.${key}`;
  return hasKey(specific) ? t(specific) : t(`field.${key}`);
}

export function optionLabel(field: string, value: string): string {
  const specific = `opt.${field}.${value}`;
  return hasKey(specific) ? t(specific) : t(`status.${value}`);
}

export function columnType(field: FieldDef): ColumnType {
  switch (field.type) {
    case "money":
      return "money";
    case "percent":
      return "percent";
    case "number":
      return "number";
    case "integer":
      return "integer";
    case "date":
      return "date";
    case "boolean":
      return "boolean";
    default:
      return "text";
  }
}

export type FormValues = Record<string, string | boolean>;

/** Converts stored values into editable strings. */
export function toFormValues(resource: ResourceId, row: Record<string, unknown> | null, can: (p: string) => boolean): FormValues {
  const def = RESOURCES[resource];
  const out: FormValues = {};
  for (const f of def.fields) {
    if (f.readOnly || (f.sensitive && !can(f.sensitive))) continue;
    const v = row ? row[f.key] : f.default;
    if (f.type === "boolean") out[f.key] = v === undefined || v === null ? false : Boolean(v);
    else if (v === null || v === undefined) out[f.key] = "";
    else if (f.type === "money" || f.type === "percent") out[f.key] = String(Number(v) / 100);
    else out[f.key] = String(v);
  }
  return out;
}

/** Converts the form strings back into the typed payload expected by the main process. */
export function fromFormValues(resource: ResourceId, values: FormValues, can: (p: string) => boolean): { payload: Record<string, unknown>; errors: Record<string, string> } {
  const def = RESOURCES[resource];
  const payload: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const f of def.fields) {
    if (f.readOnly || (f.sensitive && !can(f.sensitive))) continue;
    const raw = values[f.key];
    if (f.type === "boolean") {
      payload[f.key] = Boolean(raw);
      continue;
    }
    const s = typeof raw === "string" ? raw.trim() : "";
    if (!s) {
      if (f.required) errors[f.key] = "required";
      else payload[f.key] = ["number", "integer", "money", "percent", "date", "select", "ref"].includes(f.type) ? null : "";
      continue;
    }
    if (f.type === "money" || f.type === "percent") {
      const n = Number(s.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n)) errors[f.key] = "number";
      else payload[f.key] = toMinor(n);
    } else if (f.type === "number" || f.type === "integer") {
      const n = Number(s.replace(/\s/g, "").replace(",", "."));
      if (!Number.isFinite(n) || (f.type === "integer" && !Number.isInteger(n))) errors[f.key] = "number";
      else payload[f.key] = n;
    } else payload[f.key] = s;
  }
  return { payload, errors };
}

export function validationText(code: string): string {
  return code.includes(".") ? t(code) : t(`validation.${code}`);
}
