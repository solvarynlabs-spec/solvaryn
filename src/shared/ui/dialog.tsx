import { useEffect, useRef, type ReactNode } from "react";
import { create } from "zustand";
import { X } from "lucide-react";
import { cn } from "../lib/cn";
import { Button } from "./button";
import { useAppStore } from "@/core/app-store";

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const first = ref.current?.querySelector<HTMLElement>("input:not([type=hidden]),select,textarea,button[data-autofocus]");
    first?.focus();
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sv-fade fixed inset-0 z-50 grid place-items-center bg-[rgb(10_12_16/0.45)] p-6" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className={cn(
          "sv-panel sv-pop flex max-h-[calc(100vh-48px)] w-full flex-col shadow-2xl",
          size === "sm" && "max-w-md",
          size === "md" && "max-w-2xl",
          size === "lg" && "max-w-4xl",
          size === "xl" && "max-w-6xl",
        )}
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-[17px]">{title}</h2>
            {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
          </div>
          <button className="text-faint hover:text-ink" onClick={onClose} aria-label="close">
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div> : null}
      </div>
    </div>
  );
}

interface ConfirmRequest {
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  input?: { label: string; minLength?: number };
  resolve: (value: string | boolean | null) => void;
}

const useConfirmStore = create<{ request: ConfirmRequest | null; set: (r: ConfirmRequest | null) => void }>((set) => ({
  request: null,
  set: (request) => set({ request }),
}));

/** Promise-based confirmation dialog. Resolves true/false (or the typed text when `input` is given, null if cancelled). */
export function confirm(options: Omit<ConfirmRequest, "resolve">): Promise<any> {
  return new Promise((resolve) => useConfirmStore.getState().set({ ...options, resolve }));
}

export function ConfirmHost() {
  const request = useConfirmStore((s) => s.request);
  const setRequest = useConfirmStore((s) => s.set);
  const t = useAppStore((s) => s.t);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  if (!request) return null;
  const close = (value: string | boolean | null) => {
    request.resolve(value);
    setRequest(null);
  };
  return (
    <Dialog
      open
      size="sm"
      title={request.title}
      onClose={() => close(request.input ? null : false)}
      footer={
        <>
          <Button onClick={() => close(request.input ? null : false)}>{t("common.cancel")}</Button>
          <Button
            data-autofocus
            variant={request.danger ? "danger" : "primary"}
            onClick={() => {
              if (request.input) {
                const v = inputRef.current?.value.trim() ?? "";
                if (v.length < (request.input.minLength ?? 1)) {
                  inputRef.current?.focus();
                  return;
                }
                close(v);
              } else close(true);
            }}
          >
            {request.confirmLabel ?? t("common.confirm")}
          </Button>
        </>
      }
    >
      <p className="text-ink">{request.body}</p>
      {request.input ? (
        <label className="mt-3 block text-[12px] text-muted">
          {request.input.label}
          <textarea ref={inputRef} className="mt-1 h-20 w-full rounded-[var(--sv-radius)] border border-line bg-surface p-2 text-ink" />
        </label>
      ) : null}
    </Dialog>
  );
}
