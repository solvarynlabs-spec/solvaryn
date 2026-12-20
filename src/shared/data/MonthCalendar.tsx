import { useMemo, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { intlLocale } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { cn } from "../lib/cn";
import { Button } from "../ui/button";

export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** Month grid; the week starts on Saturday or Sunday depending on the weekend settings. */
export function MonthCalendar({
  month,
  onMonth,
  renderDay,
  onDayClick,
}: {
  month: string;
  onMonth: (month: string) => void;
  renderDay: (iso: string) => ReactNode;
  onDayClick?: (iso: string) => void;
}) {
  const locale = useAppStore((s) => s.locale);
  const weekend = useAppStore((s) => s.boot?.settings.weekendDays ?? [5, 6]);
  const t = useAppStore((s) => s.t);
  // Algeria: Friday/Saturday weekend, week starts on Sunday. Saturday/Sunday weekend: week starts on Monday.
  const firstDay = weekend.includes(0) ? 1 : 0;
  const today = new Date().toISOString().slice(0, 10);

  const { cells, dayNames, title } = useMemo(() => {
    const [y, m] = month.split("-").map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1));
    const offset = (first.getUTCDay() - firstDay + 7) % 7;
    const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const list: (string | null)[] = Array.from({ length: offset }, () => null);
    for (let d = 1; d <= days; d++) list.push(`${month}-${String(d).padStart(2, "0")}`);
    while (list.length % 7) list.push(null);
    const fmt = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" });
    const names = Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2023, 0, 1 + ((firstDay + i) % 7)))));
    const monthTitle = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", year: "numeric", timeZone: "UTC" }).format(first);
    return { cells: list, dayNames: names, title: monthTitle };
  }, [month, locale, firstDay]);

  return (
    <div className="sv-panel overflow-hidden">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="text-[16px] capitalize">{title}</h2>
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={() => onMonth(shiftMonth(month, -1))} aria-label={t("calendar.previous")}>
            <ChevronLeft size={15} className="sv-flip" />
          </Button>
          <Button size="sm" onClick={() => onMonth(today.slice(0, 7))}>
            {t("calendar.today")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onMonth(shiftMonth(month, 1))} aria-label={t("calendar.next")}>
            <ChevronRight size={15} className="sv-flip" />
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-7 border-b border-line bg-raised/50 text-center text-[11px] text-muted uppercase">
        {dayNames.map((d) => (
          <div key={d} className="py-1.5">
            {d}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((iso, i) => {
          const dow = iso ? new Date(`${iso}T00:00:00Z`).getUTCDay() : -1;
          return (
            <div
              key={iso ?? `e${i}`}
              onClick={iso && onDayClick ? () => onDayClick(iso) : undefined}
              className={cn(
                "min-h-[104px] border-b border-e border-line/70 p-1.5 [&:nth-child(7n)]:border-e-0",
                !iso && "bg-raised/30",
                iso && weekend.includes(dow) && "bg-raised/40",
                iso && onDayClick && "cursor-pointer hover:bg-accent/5",
              )}
            >
              {iso ? (
                <>
                  <div className={cn("mb-1 inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-[12px]", iso === today ? "bg-accent font-semibold text-accent-ink" : "text-muted")}>
                    {Number(iso.slice(8))}
                  </div>
                  <div className="space-y-0.5">{renderDay(iso)}</div>
                </>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
