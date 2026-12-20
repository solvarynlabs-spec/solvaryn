import { useAppStore } from "@/core/app-store";
import { Dialog } from "@/shared/ui/dialog";
import { Kbd } from "@/shared/ui/misc";

export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ["Ctrl", "K"], label: "shortcuts.palette" },
  { keys: ["Ctrl", "N"], label: "shortcuts.new" },
  { keys: ["Ctrl", "F"], label: "shortcuts.search" },
  { keys: ["Ctrl", "S"], label: "shortcuts.save" },
  { keys: ["Ctrl", "B"], label: "shortcuts.sidebar" },
  { keys: ["Ctrl", "L"], label: "shortcuts.lock" },
  { keys: ["Ctrl", "Shift", "D"], label: "shortcuts.theme" },
  { keys: ["Alt", "1…9"], label: "shortcuts.navigate" },
  { keys: ["F2"], label: "shortcuts.posSearch" },
  { keys: ["F9"], label: "shortcuts.posPay" },
  { keys: ["F5"], label: "shortcuts.refresh" },
  { keys: ["F1"], label: "shortcuts.help" },
  { keys: ["Esc"], label: "shortcuts.close" },
];

export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useAppStore((s) => s.t);
  return (
    <Dialog open={open} onClose={onClose} title={t("shortcuts.title")} size="sm">
      <ul className="divide-y divide-line">
        {SHORTCUTS.map((s) => (
          <li key={s.label} className="flex items-center justify-between gap-3 py-2">
            <span>{t(s.label)}</span>
            <span className="flex gap-1" dir="ltr">
              {s.keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
