import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { rpc } from "@/lib/rpc";
import { cn } from "@/shared/lib/cn";

export interface AppNotification {
  id: string;
  module: string;
  level: "info" | "warning" | "danger" | "success";
  title: string;
  body: string;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export function notificationText(n: AppNotification): { title: string; body: string } {
  const t = useAppStore.getState().t;
  let body = n.body;
  try {
    const parsed = JSON.parse(n.body) as { key: string } & Record<string, unknown>;
    const params = { ...parsed };
    for (const [k, v] of Object.entries(params)) {
      if (k.endsWith("Amount") && typeof v === "number") params[k] = useAppStore.getState().money(v);
      if (k.endsWith("Date") && typeof v === "string") params[k] = useAppStore.getState().date(v);
    }
    body = t(parsed.key, params);
  } catch {
    /* plain text */
  }
  return { title: t(n.title), body };
}

export function useNotifications() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const reload = async () => {
    try {
      setItems(await rpc<AppNotification[]>("notifications.list"));
    } catch {
      /* ignore while locked */
    }
  };
  useEffect(() => {
    void reload();
    const off = window.solvaryn?.onEvent((e) => {
      if (e.type === "notification") void reload();
    });
    const id = window.setInterval(() => void reload(), 120_000);
    return () => {
      off?.();
      window.clearInterval(id);
    };
  }, []);
  return { items, reload };
}

export function NotificationBell() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const navigate = useNavigate();
  const { items, reload } = useNotifications();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.readAt).length;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  async function openItem(n: AppNotification) {
    if (!n.readAt) await rpc("notifications.markRead", { ids: [n.id] }).catch(() => undefined);
    setOpen(false);
    void reload();
    if (n.link) navigate(n.link);
  }

  return (
    <div ref={ref} className="relative">
      <button
        className="relative grid h-9 w-9 place-items-center rounded-[var(--sv-radius)] text-muted hover:bg-raised hover:text-ink"
        onClick={() => setOpen((o) => !o)}
        aria-label={t("notif.title")}
        aria-expanded={open}
      >
        <Bell size={17} />
        {unread ? <span className="absolute end-1 top-1 min-w-4 rounded-full bg-danger px-1 text-[10px] leading-4 font-semibold text-white">{unread > 99 ? "99+" : unread}</span> : null}
      </button>
      {open ? (
        <div className="sv-panel sv-pop absolute end-0 top-11 z-40 flex max-h-[70vh] w-[380px] flex-col shadow-2xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="font-semibold">{t("notif.title")}</span>
            <button
              className="inline-flex items-center gap-1 text-[12px] text-muted hover:text-ink disabled:opacity-40"
              disabled={!unread}
              onClick={async () => {
                await rpc("notifications.markRead", { ids: "all" }).catch(() => undefined);
                void reload();
              }}
            >
              <CheckCheck size={14} /> {t("notif.markAll")}
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {items.length === 0 ? <p className="px-4 py-8 text-center text-muted">{t("notif.empty")}</p> : null}
            {items.slice(0, 30).map((n) => {
              const { title, body } = notificationText(n);
              return (
                <button key={n.id} onClick={() => void openItem(n)} className={cn("flex w-full gap-3 border-b border-line/60 px-4 py-3 text-start hover:bg-raised/60", !n.readAt && "bg-accent/5")}>
                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : n.level === "danger" ? "bg-danger" : n.level === "warning" ? "bg-warn" : "bg-accent")} />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium text-ink">{title}</span>
                    <span className="block text-[12px] text-muted">{body}</span>
                    <span className="mt-0.5 block text-[11px] text-faint">{date(n.createdAt)}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <button className="border-t border-line px-4 py-2 text-[12px] text-accent hover:bg-raised/60" onClick={() => (setOpen(false), navigate("/notifications"))}>
            {t("notif.viewAll")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
