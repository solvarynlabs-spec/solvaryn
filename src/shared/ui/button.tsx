import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "../lib/cn";
import { Spinner } from "./spinner";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
};

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  { className, variant = "secondary", size = "md", loading, disabled, children, type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        "inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-[background-color,color,opacity,box-shadow] duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        "rounded-[var(--sv-radius)] border select-none",
        size === "sm" && "h-7 px-2 text-[12px]",
        size === "md" && "h-9 px-3 text-[13px]",
        size === "lg" && "h-11 px-4 text-[14px]",
        variant === "primary" && "border-transparent bg-accent text-accent-ink hover:opacity-90",
        variant === "secondary" && "border-line bg-surface text-ink hover:bg-raised",
        variant === "ghost" && "border-transparent bg-transparent text-muted hover:bg-raised hover:text-ink",
        variant === "danger" && "border-transparent bg-danger text-white hover:opacity-90",
        variant === "success" && "border-transparent bg-ok text-white hover:opacity-90",
        className,
      )}
      {...props}
    >
      {loading ? <Spinner size={14} /> : null}
      {children}
    </button>
  );
});
