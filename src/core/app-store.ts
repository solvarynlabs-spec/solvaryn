import { create } from "zustand";
import { localeDir, translate, type Locale } from "@shared/i18n";
import type { AppSettings, UserPreferences } from "@shared/settings";
import type { LicenseState } from "@shared/license";
import type { ModuleId } from "@shared/modules";
import { hasPermission } from "@shared/roles";
import { formatDate, formatMoney, formatNumber } from "@shared/calc";
import { rpc } from "@/lib/rpc";
import { applyVisualTheme } from "./product/themes";

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  roleId: string;
  roleCode: string;
  permissions: string[];
  mustChangePassword: boolean;
}

export interface Bootstrap {
  product: { productId: string; productName: string; version: string; shippedModules: ModuleId[] };
  needsSetup: boolean;
  company: Record<string, any> | null;
  settings: AppSettings;
  license: LicenseState;
  activeModules: ModuleId[];
  session: { user: SessionUser; locked: boolean; preferences: UserPreferences } | null;
}

type ThemeChoice = "light" | "dark" | "system";

interface AppState {
  status: "loading" | "ready" | "error";
  error: string | null;
  boot: Bootstrap | null;
  locale: Locale;
  themeChoice: ThemeChoice;
  theme: "light" | "dark";
  sidebarCollapsed: boolean;
  pageSize: number;
  online: boolean;
  t: (key: string, params?: Record<string, unknown>) => string;
  can: (permission: string) => boolean;
  isActive: (module: ModuleId) => boolean;
  money: (minor: number | null | undefined) => string;
  num: (value: number | null | undefined, digits?: number) => string;
  date: (iso: string | null | undefined) => string;
  hydrate: () => Promise<void>;
  setLocale: (locale: Locale) => void;
  setTheme: (theme: ThemeChoice) => void;
  toggleSidebar: () => void;
  setPageSize: (size: number) => void;
  setLocked: (locked: boolean) => void;
}

function systemTheme(): "light" | "dark" {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyChrome(boot: Bootstrap | null, locale: Locale, theme: "light" | "dark") {
  document.documentElement.lang = locale;
  document.documentElement.dir = localeDir(locale);
  applyVisualTheme(boot?.product.productId ?? "erp", theme);
  if (boot) document.title = boot.product.productName;
}

function savePrefs(prefs: UserPreferences) {
  if (useAppStore.getState().boot?.session) void rpc("auth.savePreferences", prefs).catch(() => undefined);
}

export const useAppStore = create<AppState>((set, get) => ({
  status: "loading",
  error: null,
  boot: null,
  locale: "fr",
  themeChoice: "light",
  theme: systemTheme(),
  sidebarCollapsed: false,
  pageSize: 25,
  online: typeof navigator === "undefined" ? true : navigator.onLine,
  t: (key, params) => translate(get().locale, key, params),
  can: (permission) => {
    const user = get().boot?.session?.user;
    return Boolean(user && hasPermission(user.permissions, permission));
  },
  isActive: (module) => Boolean(get().boot?.activeModules.includes(module)),
  money: (minor) => formatMoney(Number(minor ?? 0), get().boot?.settings.currency ?? "DZD", get().locale),
  num: (value, digits = 2) => formatNumber(Number(value ?? 0), get().locale, digits),
  date: (iso) => formatDate(iso, get().locale, get().boot?.settings.dateFormat ?? "dmy"),
  hydrate: async () => {
    try {
      const boot = await rpc<Bootstrap>("app.bootstrap");
      const prefs = boot.session?.preferences ?? {};
      const locale = (prefs.locale ?? boot.settings.locale ?? "fr") as Locale;
      const themeChoice = (prefs.theme ?? get().themeChoice) as ThemeChoice;
      const theme = themeChoice === "system" ? systemTheme() : themeChoice;
      applyChrome(boot, locale, theme);
      set({
        status: "ready",
        error: null,
        boot,
        locale,
        themeChoice,
        theme,
        sidebarCollapsed: prefs.sidebarCollapsed ?? get().sidebarCollapsed,
        pageSize: prefs.pageSize ?? get().pageSize,
      });
    } catch (error) {
      set({ status: "error", error: error instanceof Error ? error.message : String(error) });
    }
  },
  setLocale: (locale) => {
    applyChrome(get().boot, locale, get().theme);
    set({ locale });
    savePrefs({ locale });
  },
  setTheme: (themeChoice) => {
    const theme = themeChoice === "system" ? systemTheme() : themeChoice;
    applyChrome(get().boot, get().locale, theme);
    set({ themeChoice, theme });
    savePrefs({ theme: themeChoice });
  },
  toggleSidebar: () => {
    const sidebarCollapsed = !get().sidebarCollapsed;
    set({ sidebarCollapsed });
    savePrefs({ sidebarCollapsed });
  },
  setPageSize: (pageSize) => {
    set({ pageSize });
    savePrefs({ pageSize });
  },
  setLocked: (locked) => {
    const boot = get().boot;
    if (boot?.session) set({ boot: { ...boot, session: { ...boot.session, locked } } });
  },
}));

if (typeof window !== "undefined") {
  window.addEventListener("online", () => useAppStore.setState({ online: true }));
  window.addEventListener("offline", () => useAppStore.setState({ online: false }));
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    const s = useAppStore.getState();
    if (s.themeChoice === "system") s.setTheme("system");
  });
}

/** Translate helper for non-React code. */
export function t(key: string, params?: Record<string, unknown>): string {
  return useAppStore.getState().t(key, params);
}
