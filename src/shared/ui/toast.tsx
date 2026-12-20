import { create } from "zustand";
import { CheckCircle2, Info, XCircle, X } from "lucide-react";
import { cn } from "../lib/cn";

type Kind = "success" | "error" | "info";

interface ToastItem {
  id: string;
  message: string;
  kind: Kind;
}

interface ToastState {
  items: ToastItem[];
  push: (message: string, kind?: Kind) => void;
  dismiss: (id: string) => void;
}

export const useToast = create<ToastState>((set, get) => ({
  items: [],
  push: (message, kind = "success") => {
    const id = crypto.randomUUID();
    set({ items: [...get().items.slice(-4), { id, message, kind }] });
    window.setTimeout(() => get().dismiss(id), kind === "error" ? 6000 : 3500);
  },
  dismiss: (id) => set({ items: get().items.filter((item) => item.id !== id) }),
}));

export const toast = {
  success: (m: string) => useToast.getState().push(m, "success"),
  error: (m: string) => useToast.getState().push(m, "error"),
  info: (m: string) => useToast.getState().push(m, "info"),
};

export function ToastViewport() {
  const items = useToast((state) => state.items);
  const dismiss = useToast((state) => state.dismiss);
  return (
    <div className="pointer-events-none fixed bottom-5 end-5 z-[70] flex w-96 max-w-[calc(100vw-40px)] flex-col gap-2" aria-live="polite">
      {items.map((item) => {
        const Icon = item.kind === "success" ? CheckCircle2 : item.kind === "error" ? XCircle : Info;
        return (
          <div
            key={item.id}
            role={item.kind === "error" ? "alert" : "status"}
            className={cn("sv-panel sv-slide-up pointer-events-auto flex items-start gap-2.5 px-3 py-2.5 text-ink shadow-lg", item.kind === "error" && "border-danger/50")}
          >
            <Icon size={17} className={cn("mt-0.5 shrink-0", item.kind === "success" ? "text-ok" : item.kind === "error" ? "text-danger" : "text-accent")} />
            <span className="flex-1 text-[13px]">{item.message}</span>
            <button className="text-faint hover:text-ink" onClick={() => dismiss(item.id)} aria-label="close">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
