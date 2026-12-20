import { useEffect, useState, type ReactNode } from "react";
import { useAppStore } from "@/core/app-store";
import { useDebounced, useHotkeys, useRpc, errorMessage } from "@/lib/hooks";
import { rpc } from "@/lib/rpc";
import { Button } from "../ui/button";
import { ErrorState } from "../ui/empty-state";
import { PageHeader } from "../ui/page-header";
import { toast } from "../ui/toast";
import { DataTable, Pagination, type Column } from "./DataTable";
import { ExportMenu } from "./ExportMenu";
import { exportRows } from "./export";
import { DateRange, SearchBox, Toolbar } from "./Toolbar";

/**
 * List page for custom RPC list methods that accept {search, from, to, page, pageSize, ...filters}
 * and return {rows, total}.
 */
export function ListPage<R extends Record<string, any>>({
  method,
  title,
  kicker,
  description,
  columns,
  filters,
  extraParams = {},
  withSearch = true,
  withDates = true,
  headerActions,
  onRowClick,
  actions,
  summary,
  reloadKey,
}: {
  method: string;
  title: string;
  kicker?: string;
  description?: string;
  columns: Column<R>[];
  filters?: ReactNode;
  extraParams?: Record<string, unknown>;
  withSearch?: boolean;
  withDates?: boolean;
  headerActions?: ReactNode;
  onRowClick?: (row: R) => void;
  actions?: (row: R, reload: () => void) => ReactNode;
  summary?: (data: { rows: R[]; total: number } & Record<string, any>) => ReactNode;
  reloadKey?: unknown;
}) {
  const t = useAppStore((s) => s.t);
  const pageSize = useAppStore((s) => s.pageSize);
  const setPageSize = useAppStore((s) => s.setPageSize);
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const [range, setRange] = useState({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const extraKey = JSON.stringify(extraParams);
  useEffect(() => setPage(1), [debounced, range, extraKey, pageSize]);
  const params: Record<string, unknown> = { ...extraParams, page, pageSize };
  if (withSearch) params.search = debounced;
  if (withDates) Object.assign(params, range);
  const { data, error, loading, reload } = useRpc<{ rows: R[]; total: number } & Record<string, any>>(method, params, [reloadKey]);
  useHotkeys({ f5: () => void reload() }, [reload]);

  return (
    <div className="sv-fade">
      <PageHeader
        kicker={kicker}
        title={title}
        description={description}
        actions={
          <>
            {headerActions}
            <ExportMenu
              disabled={!data?.total}
              onExport={async (format) => {
                try {
                  const all = await rpc<{ rows: R[] }>(method, { ...params, page: 1, pageSize: 10000 });
                  await exportRows(title, columns, all.rows, format);
                } catch (e) {
                  toast.error(errorMessage(e));
                }
              }}
            />
          </>
        }
      />
      <Toolbar end={data && summary ? summary(data) : undefined}>
        {withSearch ? <SearchBox value={search} onChange={setSearch} /> : null}
        {filters}
        {withDates ? <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} /> : null}
      </Toolbar>
      {error ? (
        <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} action={<Button onClick={() => void reload()}>{t("common.retry")}</Button>} />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.rows ?? []}
            loading={loading}
            onRowClick={onRowClick}
            empty={t("table.noResults")}
            actions={actions ? (row) => actions(row, () => void reload()) : undefined}
          />
          <Pagination page={page} pageSize={pageSize} total={data?.total ?? 0} onPage={setPage} onPageSize={setPageSize} />
        </>
      )}
    </div>
  );
}
