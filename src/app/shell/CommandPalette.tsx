import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CornerDownLeft, Search } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { cn } from "@/shared/lib/cn";
import { visibleNav } from "../nav";

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useAppStore((s) => s.t);
  const isActive = useAppStore((s) => s.isActive);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return visibleNav(isActive, can)
      .map((item) => ({ ...item, text: t(item.label), group: t(`nav.group.${item.group}`) }))
      .filter((item) => !q || item.text.toLowerCase().includes(q) || item.group.toLowerCase().includes(q));
  }, [query, isActive, can, t]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);
  useEffect(() => setIndex(0), [query]);

  if (!open) return null;
  const go = (path: string) => {
    navigate(path);
    onClose();
  };
  return (
    <div className="sv-fade fixed inset-0 z-[60] bg-[rgb(10_12_16/0.4)] pt-[12vh]" onMouseDown={onClose}>
      <div role="dialog" aria-label={t("palette.title")} className="sv-panel sv-pop mx-auto w-[560px] max-w-[calc(100vw-32px)] overflow-hidden shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={16} className="text-faint" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") (e.preventDefault(), setIndex((i) => Math.min(items.length - 1, i + 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setIndex((i) => Math.max(0, i - 1)));
              if (e.key === "Enter" && items[index]) go(items[index].path);
            }}
            placeholder={t("palette.placeholder")}
            className="h-12 flex-1 bg-transparent text-[15px] outline-none"
            aria-label={t("palette.placeholder")}
          />
        </div>
        <div className="max-h-[50vh] overflow-auto py-1">
          {items.length === 0 ? <p className="px-4 py-6 text-center text-muted">{t("table.noResults")}</p> : null}
          {items.map((item, i) => {
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                onMouseEnter={() => setIndex(i)}
                onClick={() => go(item.path)}
                className={cn("flex w-full items-center gap-3 px-4 py-2 text-start", i === index && "bg-accent/10")}
              >
                <Icon size={16} className="text-muted" />
                <span className="flex-1">{item.text}</span>
                <span className="text-[11px] text-faint">{item.group}</span>
                {i === index ? <CornerDownLeft size={13} className="text-faint" /> : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
