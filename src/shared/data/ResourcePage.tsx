import { toast } from "../ui/toast";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { RESOURCES, type ResourceId } from "@shared/resources";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { act, errorMessage, useDebounced, useHotkeys, useRpc } from "@/lib/hooks";
import { Button } from "../ui/button";
import { confirm } from "../ui/dialog";
import { ErrorState, EmptyState } from "../ui/empty-state";
import { Select } from "../ui/input";
import { PageHeader } from "../ui/page-header";
import { DataTable, Pagination, type Column } from "./DataTable";
import { ExportMenu } from "./ExportMenu";
import { exportRows } from "./export";
import { ResourceForm, useRefOptions } from "./ResourceForm";
import { columnType, fieldLabel, optionLabel } from "./resource-utils";
import { DateRange, SearchBox, Toolbar } from "./Toolbar";

export type Row = Record<string, any>;

export function ResourcePage({
  resource,
  kicker,
  title,
  description,
  extraColumns = [],
  rowActions,
  toolbar,
  headerActions,
  fixedFilters,
  defaults,
  hiddenFields,
  onRowClick,
  canCreate = true,
  canDelete,
  reloadKey,
  onChanged,
}: {
  resource: ResourceId;
  kicker?: string;
  title?: string;
  description?: string;
  extraColumns?: Column<Row>[];
  rowActions?: (row: Row, reload: () => void) => ReactNode;
  toolbar?: ReactNode;
  headerActions?: ReactNode;
  fixedFilters?: Record<string, string | boolean>;
  defaults?: Record<string, unknown>;
  hiddenFields?: string[];
  onRowClick?: (row: Row) => void;
  canCreate?: boolean;
  canDelete?: (row: Row) => boolean;
  reloadKey?: unknown;
  /** Called after a row is created, updated or deleted from this page. */
  onChanged?: () => void;
}) {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const storePageSize = useAppStore((s) => s.pageSize);
  const setPageSize = useAppStore((s) => s.setPageSize);
  const def = RESOURCES[resource];
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const [sort, setSort] = useState(def.defaultSort.key);
  const [dir, setDir] = useState<"asc" | "desc">(def.defaultSort.dir);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [range, setRange] = useState({ from: "", to: "" });
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const writable = can(def.write);
  const refOptions = useRefOptions(resource);

  useEffect(() => setPage(1), [debounced, filters, range, storePageSize]);

  const query = {
    resource,
    search: debounced,
    sort,
    dir,
    page,
    pageSize: storePageSize,
    filters: { ...filters, ...(fixedFilters ?? {}) },
    from: range.from,
    to: range.to,
  };
  const { data, error, loading, reload } = useRpc<{ rows: Row[]; total: number }>("resource.list", query, [reloadKey]);

  useHotkeys(
    {
      "ctrl+n": () => writable && canCreate && setEditing({ id: null }),
      "ctrl+f": () => searchRef.current?.focus(),
      f5: () => void reload(),
    },
    [writable, canCreate, reload],
  );

  const columns = useMemo<Column<Row>[]>(() => {
    const visible = def.fields.filter((f) => f.list && (!f.sensitive || can(f.sensitive)) && !(fixedFilters && f.key in fixedFilters));
    const cols: Column<Row>[] = visible.map((f) => ({
      key: f.key,
      label: fieldLabel(resource, f.key),
      type: columnType(f),
      render:
        f.type === "ref"
          ? (r) => r[`${f.key}Label`] ?? <span className="text-faint">—</span>
          : f.type === "select"
            ? (r) => (r[f.key] ? optionLabel(f.key, String(r[f.key])) : <span className="text-faint">—</span>)
            : undefined,
      exportValue: f.type === "ref" ? (r) => r[`${f.key}Label`] ?? "" : f.type === "select" ? (r) => (r[f.key] ? optionLabel(f.key, String(r[f.key])) : "") : undefined,
    }));
    for (const v of def.virtual ?? []) {
      if (v.key === "fullName") continue;
      cols.push({ key: v.key, label: fieldLabel(resource, v.key), type: v.type === "text" ? "text" : v.type });
    }
    return [...cols, ...extraColumns];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource, can, extraColumns, t]);

  const filterFields = def.fields.filter((f) => f.filter && !(fixedFilters && f.key in fixedFilters) && (f.type === "select" || f.type === "ref" || f.type === "boolean"));
  const pageTitle = title ?? t(`res.${resource}.title`);

  async function remove(row: Row) {
    const ok = await confirm({ title: t("common.deleteTitle"), body: t("common.deleteBody"), danger: true, confirmLabel: t("common.delete") });
    if (!ok) return;
    if (await act(() => rpc("resource.delete", { resource, id: row.id }), t("common.deleted"))) {
      void reload();
      onChanged?.();
    }
  }

  async function doExport(format: "csv" | "xlsx" | "pdf" | "print") {
    try {
      const all = await rpc<{ rows: Row[] }>("resource.list", { ...query, page: 1, pageSize: 10000 });
      await exportRows(pageTitle, columns, all.rows, format);
    } catch (e) {

      toast.error(errorMessage(e));
    }
  }

  return (
    <div className="sv-fade">
      <PageHeader
        kicker={kicker}
        title={pageTitle}
        description={description ?? t(`res.${resource}.description`)}
        actions={
          <>
            {headerActions}
            <ExportMenu onExport={doExport} disabled={!data?.total} />
            {writable && canCreate ? (
              <Button variant="primary" onClick={() => setEditing({ id: null })} title="Ctrl+N">
                <Plus size={15} />
                {t(`res.${resource}.new`)}
              </Button>
            ) : null}
          </>
        }
      />
      <Toolbar end={toolbar}>
        <SearchBox ref={searchRef} value={search} onChange={setSearch} />
        {filterFields.map((f) => (
          <Select
            key={f.key}
            className="w-auto min-w-[150px]"
            value={filters[f.key] ?? ""}
            onChange={(e) => setFilters((prev) => ({ ...prev, [f.key]: e.target.value }))}
            aria-label={fieldLabel(resource, f.key)}
          >
            <option value="">{fieldLabel(resource, f.key)} : {t("common.all")}</option>
            {f.type === "boolean" ? (
              <>
                <option value="true">{t("common.yes")}</option>
                <option value="false">{t("common.no")}</option>
              </>
            ) : f.type === "select" ? (
              (f.options ?? []).map((o) => (
                <option key={o} value={o}>
                  {optionLabel(f.key, o)}
                </option>
              ))
            ) : (
              (refOptions[f.key] ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))
            )}
          </Select>
        ))}
        {def.dateField ? <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} /> : null}
      </Toolbar>
      {error ? (
        <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} action={<Button onClick={() => void reload()}>{t("common.retry")}</Button>} />
      ) : data && data.total === 0 && !debounced && !Object.values(filters).some(Boolean) && !range.from && !range.to ? (
        <EmptyState
          title={t(`res.${resource}.emptyTitle`)}
          body={t(`res.${resource}.emptyBody`)}
          action={
            writable && canCreate ? (
              <Button variant="primary" onClick={() => setEditing({ id: null })}>
                <Plus size={15} />
                {t(`res.${resource}.new`)}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={data?.rows ?? []}
            loading={loading}
            sort={sort}
            dir={dir}
            onSort={(key) => {
              if (key === sort) setDir(dir === "asc" ? "desc" : "asc");
              else {
                setSort(key);
                setDir("asc");
              }
            }}
            onRowClick={onRowClick ?? ((row) => setEditing({ id: row.id }))}
            empty={t("table.noResults")}
            actions={(row) => (
              <div className="flex justify-end gap-0.5">
                {rowActions?.(row, () => void reload())}
                {writable ? (
                  <Button size="sm" variant="ghost" onClick={() => setEditing({ id: row.id })} aria-label={t("common.edit")} title={t("common.edit")}>
                    <Pencil size={14} />
                  </Button>
                ) : null}
                {writable && (canDelete ? canDelete(row) : true) ? (
                  <Button size="sm" variant="ghost" onClick={() => void remove(row)} aria-label={t("common.delete")} title={t("common.delete")}>
                    <Trash2 size={14} />
                  </Button>
                ) : null}
              </div>
            )}
          />
          <Pagination page={page} pageSize={storePageSize} total={data?.total ?? 0} onPage={setPage} onPageSize={setPageSize} />
        </>
      )}
      <ResourceForm
        resource={resource}
        id={editing?.id ?? null}
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        onSaved={() => {
          void reload();
          onChanged?.();
        }}
        defaults={{ ...(defaults ?? {}), ...(fixedFilters ?? {}) }}
        hidden={hiddenFields}
      />
    </div>
  );
}
