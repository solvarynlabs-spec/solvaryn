import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText, Printer, Sheet } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { Button } from "../ui/button";
import type { ExportFormat } from "./export";

export function ExportMenu({ onExport, disabled }: { onExport: (format: ExportFormat) => Promise<void> | void; disabled?: boolean }) {
  const t = useAppStore((s) => s.t);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const items: { format: ExportFormat; label: string; icon: typeof Download }[] = [
    { format: "csv", label: t("export.csv"), icon: Sheet },
    { format: "xlsx", label: t("export.xlsx"), icon: FileSpreadsheet },
    { format: "pdf", label: t("export.pdf"), icon: FileText },
    { format: "print", label: t("export.print"), icon: Printer },
  ];
  return (
    <div ref={ref} className="relative">
      <Button disabled={disabled} loading={busy} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Download size={15} />
        {t("export.label")}
      </Button>
      {open ? (
        <div role="menu" className="sv-panel sv-pop absolute end-0 top-10 z-30 w-48 py-1 shadow-xl">
          {items.map(({ format, label, icon: Icon }) => (
            <button
              key={format}
              role="menuitem"
              className="flex w-full items-center gap-2 px-3 py-2 text-start text-[13px] hover:bg-raised"
              onClick={async () => {
                setOpen(false);
                setBusy(true);
                try {
                  await onExport(format);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Icon size={15} className="text-muted" />
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
