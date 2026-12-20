import { forwardRef, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { Input } from "../ui/input";

export const SearchBox = forwardRef<HTMLInputElement, { value: string; onChange: (v: string) => void; placeholder?: string }>(function SearchBox(
  { value, onChange, placeholder },
  ref,
) {
  const t = useAppStore((s) => s.t);
  return (
    <div className="relative w-72 max-w-full">
      <Search size={15} className="pointer-events-none absolute inset-y-0 start-2.5 my-auto text-faint" />
      <Input ref={ref} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? t("common.searchHint")} className="ps-8 pe-8" aria-label={t("common.search")} />
      {value ? (
        <button className="absolute inset-y-0 end-2 my-auto text-faint hover:text-ink" onClick={() => onChange("")} aria-label={t("common.clear")}>
          <X size={14} />
        </button>
      ) : null}
    </div>
  );
});

export function Toolbar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-2">{children}</div>
      {end ? <div className="flex flex-wrap items-center gap-2">{end}</div> : null}
    </div>
  );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const t = useAppStore((s) => s.t);
  return (
    <div className="flex items-center gap-1.5 text-[12px] text-muted">
      <Input type="date" className="h-9 w-[150px]" value={from} onChange={(e) => onChange(e.target.value, to)} aria-label={t("common.from")} />
      <span>→</span>
      <Input type="date" className="h-9 w-[150px]" value={to} onChange={(e) => onChange(from, e.target.value)} aria-label={t("common.to")} />
    </div>
  );
}
