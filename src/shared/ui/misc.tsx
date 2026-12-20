import { Children, type ReactNode } from "react";
import { cn } from "../lib/cn";

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "ok" | "warn" | "danger" | "accent"; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded-[var(--sv-radius)] border px-1.5 py-[1px] text-[11px] font-medium",
        tone === "neutral" && "border-line bg-raised text-muted",
        tone === "ok" && "border-ok/40 bg-ok/10 text-ok",
        tone === "warn" && "border-warn/40 bg-warn/10 text-warn",
        tone === "danger" && "border-danger/40 bg-danger/10 text-danger",
        tone === "accent" && "border-accent/40 bg-accent/10 text-accent",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="mb-4 flex flex-wrap gap-1 border-b border-line">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          role="tab"
          aria-selected={value === tab.id}
          onClick={() => onChange(tab.id)}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-[13px] transition-colors",
            value === tab.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, hint, tone, icon }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "ok" | "warn" | "danger"; icon?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-3 px-5 py-4">
      {icon ? (
        <span
          className="sv-icon-tile mt-0.5"
          style={tone ? { color: `var(--sv-${tone})`, background: `color-mix(in srgb, var(--sv-${tone}) 10%, transparent)` } : undefined}
        >
          {icon}
        </span>
      ) : null}
      <div className="min-w-0">
        <div className="truncate text-[12px] font-medium text-muted">{label}</div>
        <div className={cn("sv-num mt-0.5 truncate text-[20px] font-semibold", tone === "ok" && "text-ok", tone === "warn" && "text-warn", tone === "danger" && "text-danger")}>{value}</div>
        {hint ? <div className="mt-0.5 truncate text-[12px] text-faint">{hint}</div> : null}
      </div>
    </div>
  );
}

export function StatRow({ children, className }: { children: ReactNode; className?: string }) {
  if (!Children.toArray(children).length) return null;
  return <div className={cn("sv-panel grid divide-line max-md:divide-y md:grid-flow-col md:auto-cols-fr md:divide-x rtl:md:divide-x-reverse", className)}>{children}</div>;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-raised px-1.5 py-0.5 font-mono text-[11px] text-muted">{children}</kbd>;
}
