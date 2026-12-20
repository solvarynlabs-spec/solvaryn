import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useAppStore } from "@/core/app-store";

/** Sober palette: navy, steel blue, slate teal, sand, grey, muted plum. */
export const SERIES_COLORS = ["var(--sv-accent)", "#7fa3cf", "#4f8a8b", "#c9a227", "#9aa3b2", "#8a6f9e"];

function useAxis() {
  const money = useAppStore((s) => s.money);
  const locale = useAppStore((s) => s.locale);
  const compact = (minor: number) =>
    new Intl.NumberFormat(locale === "ar" ? "ar-DZ" : locale === "en" ? "en-GB" : "fr-DZ", { notation: "compact", maximumFractionDigits: 1 }).format(minor / 100);
  return { money, compact };
}

const tooltipStyle = {
  background: "var(--sv-surface)",
  border: "1px solid var(--sv-line)",
  borderRadius: "var(--sv-radius)",
  color: "var(--sv-ink)",
  fontSize: 12,
  boxShadow: "0 4px 12px rgba(16, 24, 40, 0.08)",
  padding: "8px 10px",
};
const legendStyle = { fontSize: 12, color: "var(--sv-muted)", paddingTop: 8 };
const axisTick = { fill: "var(--sv-faint)", fontSize: 11 };

export function MoneyAreaChart({
  data,
  xKey,
  series,
  height = 260,
  formatX,
}: {
  data: Record<string, any>[];
  xKey: string;
  series: { key: string; label: string }[];
  height?: number;
  formatX?: (v: string) => string;
}) {
  const { money, compact } = useAxis();
  const dir = useAppStore((s) => (s.locale === "ar" ? "rtl" : "ltr"));
  return (
    <div style={{ height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke="var(--sv-line)" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={formatX} tick={axisTick} axisLine={{ stroke: "var(--sv-line)" }} tickLine={false} reversed={dir === "rtl"} minTickGap={16} />
          <YAxis tickFormatter={compact} tick={axisTick} axisLine={false} tickLine={false} width={56} orientation={dir === "rtl" ? "right" : "left"} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => money(Number(v ?? 0))} labelFormatter={(l) => (formatX ? formatX(String(l)) : String(l))} />
          {series.length > 1 ? <Legend wrapperStyle={legendStyle} iconType="square" iconSize={9} /> : null}
          {series.map((s, i) => (
            <Area key={s.key} type="linear" dataKey={s.key} name={s.label} stackId="1" stroke={SERIES_COLORS[i]} strokeWidth={1.75} fill={SERIES_COLORS[i]} fillOpacity={0.08} dot={false} activeDot={{ r: 3 }} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MoneyBarChart({
  data,
  xKey,
  series,
  height = 260,
  formatX,
  stacked,
}: {
  data: Record<string, any>[];
  xKey: string;
  series: { key: string; label: string }[];
  height?: number;
  formatX?: (v: string) => string;
  stacked?: boolean;
}) {
  const { money, compact } = useAxis();
  const dir = useAppStore((s) => (s.locale === "ar" ? "rtl" : "ltr"));
  return (
    <div style={{ height }} dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barCategoryGap="22%">
          <CartesianGrid stroke="var(--sv-line)" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={formatX} tick={axisTick} axisLine={{ stroke: "var(--sv-line)" }} tickLine={false} reversed={dir === "rtl"} />
          <YAxis tickFormatter={compact} tick={axisTick} axisLine={false} tickLine={false} width={56} orientation={dir === "rtl" ? "right" : "left"} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => money(Number(v ?? 0))} labelFormatter={(l) => (formatX ? formatX(String(l)) : String(l))} cursor={{ fill: "var(--sv-raised)", opacity: 0.6 }} />
          {series.length > 1 ? <Legend wrapperStyle={legendStyle} iconType="square" iconSize={9} /> : null}
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} fill={SERIES_COLORS[i]} radius={stacked ? (i === series.length - 1 ? [2, 2, 0, 0] : 0) : [2, 2, 0, 0]} stackId={stacked ? "1" : undefined} maxBarSize={stacked ? 22 : 36} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
