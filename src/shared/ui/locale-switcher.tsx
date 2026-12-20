import { Languages } from "lucide-react";
import type { Locale } from "@shared/i18n";
import { useAppStore } from "@/core/app-store";

export const LOCALES: { id: Locale; label: string }[] = [
  { id: "fr", label: "Français" },
  { id: "en", label: "English" },
  { id: "ar", label: "العربية" },
];

export function LocaleSwitcher() {
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const t = useAppStore((s) => s.t);
  return (
    <label className="flex items-center gap-1.5 text-[12px] text-muted">
      <Languages size={14} />
      <select className="h-7 rounded-[var(--sv-radius)] border border-line bg-surface px-1.5 text-ink" value={locale} onChange={(e) => setLocale(e.target.value as Locale)} aria-label={t("settings.language")}>
        {LOCALES.map((l) => (
          <option key={l.id} value={l.id}>
            {l.label}
          </option>
        ))}
      </select>
    </label>
  );
}
