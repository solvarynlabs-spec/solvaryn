import { toast } from "../ui/toast";
import { rpc } from "@/lib/rpc";
import { act } from "@/lib/hooks";
import { t } from "@/core/app-store";
import type { Column } from "./DataTable";

export type ExportFormat = "csv" | "xlsx" | "pdf" | "print";

/** Exports already-loaded rows through the main process (CSV/XLSX/PDF/print). */
export async function exportRows<R extends Record<string, any>>(
  title: string,
  columns: Column<R>[],
  rows: R[],
  format: ExportFormat,
  subtitle?: string,
): Promise<void> {
  const cols = columns.filter((c) => c.key !== "_actions");
  const data = rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const c of cols) {
      const v = c.exportValue ? c.exportValue(row) : row[c.key];
      out[c.key] = c.type === "status" && v ? t(`status.${String(v)}`) : c.type === "boolean" ? (v ? t("common.yes") : t("common.no")) : c.type === "datetime" && v ? String(v).slice(0, 10) : v;
    }
    return out;
  });
  const result = await act(() =>
    rpc<{ path?: string | null; printed?: boolean }>("export.table", {
      title,
      subtitle: subtitle ?? "",
      fileName: title,
      format,
      columns: cols.map((c) => ({ key: c.key, label: c.label, type: exportType(c.type) })),
      rows: data,
    }),
  );
  if (result?.path) {

    toast.success(t("export.saved"));
  }
}

function exportType(type: Column<never>["type"]): string {
  switch (type) {
    case "money":
    case "number":
    case "percent":
    case "date":
      return type;
    case "integer":
      return "number";
    case "datetime":
      return "date";
    default:
      return "text";
  }
}
