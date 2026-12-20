import { forwardRef, useEffect, useState } from "react";
import { toMinor } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { cn } from "../lib/cn";
import { Input } from "./input";

/** Amount input editing a decimal string, exposing minor units. */
export const MoneyInput = forwardRef<
  HTMLInputElement,
  { value: number | null; onChange: (minor: number | null) => void; className?: string; autoFocus?: boolean; disabled?: boolean; "aria-label"?: string; suffix?: string }
>(function MoneyInput({ value, onChange, className, suffix, ...rest }, ref) {
  const currency = useAppStore((s) => s.boot?.settings.currency ?? "DZD");
  const [text, setText] = useState(value === null ? "" : String(value / 100));
  useEffect(() => {
    const current = text.trim() === "" ? null : toMinor(text);
    if (current !== value) setText(value === null ? "" : String(value / 100));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="relative">
      <Input
        ref={ref}
        inputMode="decimal"
        className={cn("sv-num pe-12 text-end", className)}
        value={text}
        onChange={(e) => {
          const v = e.target.value.replace(/[^\d.,\s]/g, "");
          setText(v);
          onChange(v.trim() === "" ? null : toMinor(v));
        }}
        onFocus={(e) => e.target.select()}
        {...rest}
      />
      <span className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-[12px] text-faint">{suffix ?? currency}</span>
    </div>
  );
});
