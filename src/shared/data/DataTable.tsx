import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { cn } from "../lib/cn";
import { useAppStore } from "@/core/app-store";
import { Badge } from "../ui/misc";

export type ColumnType = "text" | "money" | "number" | "integer" | "percent" | "date" | "datetime" | "boolean" | "status";

export interface Column<R> {
  key: string;
  label: string;
  type?: ColumnType;
  sortable?: boolean;
  align?: "start" | "end" | "center";
  width?: string;
  render?: (row: R) => ReactNode;
  /** Value used for exports (defaults to row[key]). */
  exportValue?: (row: R) => unknown;
}

export function useCellFormatter() {
  const { money, num, date, t } = useAppStore.getState();
  return (type: ColumnType | undefined, value: unknown): ReactNode => {
    if (value === null || value === undefined || value === "") return <span className="text-faint">—</span>;
    switch (type) {
      case "money":
        return money(Number(value));
      case "number":
        return num(Number(value), Number.isInteger(Number(value)) ? 0 : 2);
      case "integer":
        return num(Number(value), 0);
      case "percent":
        return `${num(Number(value) / 100, 2)} %`;
      case "date":
        return date(String(value));
      case "datetime":
        return `${date(String(value))} ${String(value).slice(11, 16)}`;
      case "boolean":
        return value ? <Badge tone="ok">{t("common.yes")}</Badge> : <Badge>{t("common.no")}</Badge>;
      case "status":
        return <StatusBadge status={String(value)} />;
      default:
        return String(value);
    }
  };
}

const STATUS_TONES: Record<string, "ok" | "warn" | "danger" | "accent" | "neutral"> = {
  paid: "ok",
  completed: "ok",
  approved: "ok",
  accepted: "ok",
  active: "ok",
  won: "ok",
  validated: "ok",
  issued: "accent",
  open: "accent",
  sent: "accent",
  partial: "warn",
  pending: "warn",
  draft: "neutral",
  overdue: "danger",
  cancelled: "danger",
  rejected: "danger",
  refunded: "danger",
  lost: "danger",
  expired: "danger",
  closed: "neutral",
  inactive: "neutral",
  terminated: "neutral",
  new: "accent",
  qualified: "ok",
  converted: "ok",
  in_progress: "warn",
};

export function StatusBadge({ status }: { status: string }) {
  const t = useAppStore((s) => s.t);
  return <Badge tone={STATUS_TONES[status] ?? "neutral"}>{t(`status.${status}`)}</Badge>;
}

export function DataTable<R extends Record<string, any>>({
  columns,
  rows,
  sort,
  dir,
  onSort,
  onRowClick,
  rowKey = (r) => String(r.id),
  actions,
  footer,
  empty,
  loading,
  dense,
  selectedId,
}: {
  columns: Column<R>[];
  rows: R[];
  sort?: string;
  dir?: "asc" | "desc";
  onSort?: (key: string) => void;
  onRowClick?: (row: R) => void;
  rowKey?: (row: R) => string;
  actions?: (row: R) => ReactNode;
  footer?: ReactNode;
  empty?: ReactNode;
  loading?: boolean;
  dense?: boolean;
  selectedId?: string | null;
}) {
  const format = useCellFormatter();
  useAppStore((s) => s.locale);
  return (
    <div className={cn("sv-panel overflow-hidden", loading && "opacity-70")}>
      <div className="overflow-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-line bg-raised/60 text-[12px] text-muted">
              {columns.map((col) => {
                const numeric = ["money", "number", "integer", "percent"].includes(col.type ?? "");
                const align = col.align ?? (numeric ? "end" : "start");
                const active = sort === col.key;
                return (
                  <th
                    key={col.key}
                    style={{ width: col.width }}
                    className={cn("whitespace-nowrap px-3 py-2 font-medium", align === "end" ? "text-end" : align === "center" ? "text-center" : "text-start")}
                    aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}
                  >
                    {col.sortable !== false && onSort ? (
                      <button className={cn("inline-flex items-center gap-1 hover:text-ink", active && "text-ink")} onClick={() => onSort(col.key)}>
                        {col.label}
                        {active ? dir === "asc" ? <ArrowUp size={12} /> : <ArrowDown size={12} /> : null}
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
              {actions ? <th className="w-px px-3 py-2" /> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = rowKey(row);
              return (
                <tr
                  key={id}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={cn(
                    "border-b border-line/70 last:border-b-0",
                    onRowClick && "cursor-pointer hover:bg-raised/50",
                    selectedId === id && "bg-accent/10",
                  )}
                >
                  {columns.map((col) => {
                    const numeric = ["money", "number", "integer", "percent"].includes(col.type ?? "");
                    const align = col.align ?? (numeric ? "end" : "start");
                    return (
                      <td
                        key={col.key}
                        className={cn(
                          dense ? "px-3 py-1.5" : "px-3 py-2",
                          "max-w-[360px] truncate",
                          numeric && "sv-num tabular-nums",
                          align === "end" ? "text-end" : align === "center" ? "text-center" : "text-start",
                        )}
                      >
                        {col.render ? col.render(row) : format(col.type, row[col.key])}
                      </td>
                    );
                  })}
                  {actions ? (
                    <td className="whitespace-nowrap px-2 py-1 text-end" onClick={(e) => e.stopPropagation()}>
                      {actions(row)}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
          {footer ? <tfoot className="border-t border-line bg-raised/40 font-medium">{footer}</tfoot> : null}
        </table>
      </div>
      {rows.length === 0 && !loading ? <div className="px-5 py-10 text-center text-muted">{empty}</div> : null}
    </div>
  );
}

export function Pagination({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize?: (size: number) => void;
}) {
  const t = useAppStore((s) => s.t);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const btn = "grid h-7 w-7 place-items-center rounded-[var(--sv-radius)] text-muted hover:bg-raised hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[12px] text-muted">
      <span>{t("table.range", { from, to, total })}</span>
      <div className="flex items-center gap-1">
        {onPageSize ? (
          <select className="me-2 h-7 rounded-[var(--sv-radius)] border border-line bg-surface px-1 text-ink" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} aria-label={t("table.pageSize")}>
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {t("table.perPage", { n })}
              </option>
            ))}
          </select>
        ) : null}
        <button className={btn} disabled={page <= 1} onClick={() => onPage(1)} aria-label={t("table.first")}>
          <ChevronsLeft size={14} className="sv-flip" />
        </button>
        <button className={btn} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label={t("table.previous")}>
          <ChevronLeft size={14} className="sv-flip" />
        </button>
        <span className="px-2 text-ink">{t("table.page", { page, pages })}</span>
        <button className={btn} disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label={t("table.next")}>
          <ChevronRight size={14} className="sv-flip" />
        </button>
        <button className={btn} disabled={page >= pages} onClick={() => onPage(pages)} aria-label={t("table.last")}>
          <ChevronsRight size={14} className="sv-flip" />
        </button>
      </div>
    </div>
  );
}
