import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate, Link } from "react-router-dom";
import { KeyRound, Keyboard, Lock, LogOut, Monitor, Moon, Search, Sun, User } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { rpc, onSessionProblem } from "@/lib/rpc";
import { useHotkeys } from "@/lib/hooks";
import { cn } from "@/shared/lib/cn";
import { Dialog } from "@/shared/ui/dialog";
import { Kbd } from "@/shared/ui/misc";
import { LOCALES } from "@/shared/ui/locale-switcher";
import { toast } from "@/shared/ui/toast";
import { ChangePasswordForm, LockScreen } from "../pages/AuthPages";
import { visibleNav } from "../nav";
import { CommandPalette } from "./CommandPalette";
import { NotificationBell } from "./Notifications";
import { ShortcutsHelp } from "./ShortcutsHelp";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

export function AppShell({ children }: { children: ReactNode }) {
  const t = useAppStore((s) => s.t);
  const boot = useAppStore((s) => s.boot)!;
  const locked = Boolean(boot.session?.locked);
  const setLocked = useAppStore((s) => s.setLocked);
  const hydrate = useAppStore((s) => s.hydrate);
  const toggleSidebar = useAppStore((s) => s.toggleSidebar);
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const isActive = useAppStore((s) => s.isActive);
  const can = useAppStore((s) => s.can);
  const navigate = useNavigate();
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [password, setPassword] = useState(Boolean(boot.session?.user.mustChangePassword));

  // Auto-lock is enforced by the main process; user activity keeps the session alive.
  const lastPing = useRef(0);
  useEffect(() => {
    const ping = () => {
      if (Date.now() - lastPing.current < 45_000 || useAppStore.getState().boot?.session?.locked) return;
      lastPing.current = Date.now();
      void rpc("auth.activity").catch(() => undefined);
    };
    const events = ["mousedown", "keydown", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, ping, { passive: true }));
    const off = onSessionProblem((code) => {
      if (code === "SESSION_LOCKED") setLocked(true);
      else void hydrate();
    });
    const offEvents = window.solvaryn?.onEvent((e) => {
      if (e.type === "session") void hydrate();
      if (e.type === "update") {
        const p = e.payload as { status: string; version?: string };
        if (p.status === "downloaded") toast.info(t("updates.ready", { version: p.version ?? "" }));
      }
    });
    return () => {
      events.forEach((e) => window.removeEventListener(e, ping));
      off();
      offEvents?.();
    };
  }, [setLocked, hydrate, t]);

  const lock = async () => {
    await rpc("auth.lock").catch(() => undefined);
    setLocked(true);
  };

  useHotkeys(
    {
      "ctrl+k": () => setPalette((p) => !p),
      "ctrl+b": toggleSidebar,
      "ctrl+l": () => void lock(),
      "ctrl+shift+d": () => setTheme(theme === "dark" ? "light" : "dark"),
      f1: () => setHelp(true),
      ...Object.fromEntries(
        visibleNav(isActive, can)
          .filter((i) => !i.hidden)
          .slice(0, 9)
          .map((item, i) => [`alt+${i + 1}`, () => navigate(item.path)]),
      ),
    },
    [theme, isActive, can],
    !locked,
  );

  return (
    <div className="flex h-full flex-col">
      <TitleBar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4">
            <button
              onClick={() => setPalette(true)}
              className="flex h-8 w-72 max-w-[45vw] items-center gap-2 rounded-[var(--sv-radius)] border border-line bg-canvas px-2.5 text-[13px] text-faint hover:border-accent"
            >
              <Search size={14} />
              <span className="flex-1 truncate text-start">{t("palette.placeholder")}</span>
              <span dir="ltr" className="flex gap-0.5">
                <Kbd>Ctrl</Kbd>
                <Kbd>K</Kbd>
              </span>
            </button>
            <div className="flex items-center gap-1">
              <NotificationBell />
              <UserMenu onLock={() => void lock()} onPassword={() => setPassword(true)} onHelp={() => setHelp(true)} />
            </div>
          </header>
          <LicenseBanner />
          <main className="min-h-0 flex-1 overflow-auto px-6 py-5">{children}</main>
        </div>
      </div>
      <CommandPalette open={palette} onClose={() => setPalette(false)} />
      <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
      <Dialog open={password} onClose={() => !boot.session?.user.mustChangePassword && setPassword(false)} title={t("password.title")} size="sm">
        <ChangePasswordForm
          forced={boot.session?.user.mustChangePassword}
          onDone={() => {
            toast.success(t("password.changed"));
            setPassword(false);
            void hydrate();
          }}
        />
      </Dialog>
      {locked ? <LockScreen /> : null}
    </div>
  );
}

function LicenseBanner() {
  const t = useAppStore((s) => s.t);
  const license = useAppStore((s) => s.boot?.license);
  const can = useAppStore((s) => s.can);
  if (!license) return null;
  let tone: "warn" | "danger" | null = null;
  let text = "";
  if (license.readOnly) {
    tone = "danger";
    text = t(license.reason === "clock" ? "license.banner.clock" : "license.banner.readOnly");
  } else if (license.status === "trial") {
    tone = "warn";
    text = t("license.banner.trial", { days: license.daysLeft ?? 0 });
  } else if (license.daysLeft !== null && license.daysLeft <= 14) {
    tone = "warn";
    text = t("license.banner.expiring", { days: license.daysLeft });
  }
  if (!tone) return null;
  return (
    <div className={cn("flex items-center justify-between gap-3 border-b px-4 py-1.5 text-[12px]", tone === "danger" ? "border-danger/40 bg-danger/10 text-danger" : "border-warn/30 bg-warn/10 text-warn")}>
      <span>{text}</span>
      {can("license.manage") ? (
        <Link to="/admin/license" className="font-medium underline-offset-2 hover:underline">
          {t("license.manageAction")}
        </Link>
      ) : null}
    </div>
  );
}

function UserMenu({ onLock, onPassword, onHelp }: { onLock: () => void; onPassword: () => void; onHelp: () => void }) {
  const t = useAppStore((s) => s.t);
  const user = useAppStore((s) => s.boot?.session?.user);
  const themeChoice = useAppStore((s) => s.themeChoice);
  const setTheme = useAppStore((s) => s.setTheme);
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const hydrate = useAppStore((s) => s.hydrate);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  if (!user) return null;
  const initials = user.displayName
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const item = "flex w-full items-center gap-2.5 px-3 py-2 text-start text-[13px] hover:bg-raised";
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-[var(--sv-radius)] px-2 py-1 hover:bg-raised" aria-expanded={open}>
        <span className="grid h-7 w-7 place-items-center rounded-full bg-accent text-[11px] font-semibold text-accent-ink">{initials}</span>
        <span className="hidden text-start leading-tight md:block">
          <span className="block text-[13px]">{user.displayName}</span>
          <span className="block text-[11px] text-faint">{t(`role.${user.roleCode}`)}</span>
        </span>
      </button>
      {open ? (
        <div className="sv-panel sv-pop absolute end-0 top-11 z-40 w-64 py-1 shadow-2xl">
          <div className="border-b border-line px-3 py-2 text-[12px] text-muted">
            <User size={12} className="me-1 inline" />
            {user.email}
          </div>
          <div className="flex gap-1 border-b border-line px-3 py-2">
            {(
              [
                ["light", Sun],
                ["dark", Moon],
                ["system", Monitor],
              ] as const
            ).map(([id, Icon]) => (
              <button
                key={id}
                onClick={() => setTheme(id)}
                className={cn("flex flex-1 items-center justify-center gap-1 rounded-[var(--sv-radius)] py-1.5 text-[12px]", themeChoice === id ? "bg-accent text-accent-ink" : "text-muted hover:bg-raised")}
              >
                <Icon size={13} /> {t(`theme.${id}`)}
              </button>
            ))}
          </div>
          <div className="flex gap-1 border-b border-line px-3 py-2">
            {LOCALES.map((l) => (
              <button
                key={l.id}
                onClick={() => setLocale(l.id)}
                className={cn("flex-1 rounded-[var(--sv-radius)] py-1.5 text-[12px]", locale === l.id ? "bg-accent text-accent-ink" : "text-muted hover:bg-raised")}
              >
                {l.label}
              </button>
            ))}
          </div>
          <button className={item} onClick={() => (setOpen(false), onPassword())}>
            <KeyRound size={15} className="text-muted" /> {t("password.title")}
          </button>
          <button className={item} onClick={() => (setOpen(false), onHelp())}>
            <Keyboard size={15} className="text-muted" /> {t("shortcuts.title")}
          </button>
          <button className={item} onClick={() => (setOpen(false), onLock())}>
            <Lock size={15} className="text-muted" /> {t("lock.action")}
          </button>
          <button
            className={cn(item, "text-danger")}
            onClick={async () => {
              await rpc("auth.logout").catch(() => undefined);
              await hydrate();
            }}
          >
            <LogOut size={15} /> {t("auth.logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
