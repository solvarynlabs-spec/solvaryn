export type ProductId = "pos" | "stock" | "invoice" | "erp" | "crm" | "hr" | "finance" | "payroll" | "clinic" | "dental" | "pharmacy" | "vet" | "lab" | "physio";

export interface ThemePalette {
  canvas: string;
  surface: string;
  raised: string;
  line: string;
  ink: string;
  muted: string;
  faint: string;
  accent: string;
  accentInk: string;
  sidebar: string;
  sidebarInk: string;
  sidebarMuted: string;
  sidebarActive: string;
  titlebar: string;
  danger: string;
  ok: string;
  warn: string;
}

export interface ProductVisualTheme {
  /** "medical" switches the shell to the coloured sidebar of the health editions. */
  look?: "sober" | "medical";
  fontSans: string;
  fontDisplay: string;
  radius: string;
  light: ThemePalette;
  dark: ThemePalette;
}

/**
 * One sober, professional look shared by every edition: neutral greys, a navy
 * accent, light chrome. Editions only differ by their name and icon.
 */
const LIGHT: ThemePalette = {
  canvas: "#f3f5f8",
  surface: "#ffffff",
  raised: "#eef1f5",
  line: "#dde2e9",
  ink: "#1d2433",
  muted: "#5a6474",
  faint: "#8b94a3",
  accent: "#1f4f8f",
  accentInk: "#ffffff",
  sidebar: "#f8f9fb",
  sidebarInk: "#1d2433",
  sidebarMuted: "#5a6474",
  sidebarActive: "#e6edf7",
  titlebar: "#eceff3",
  danger: "#b42318",
  ok: "#17804a",
  warn: "#a35c06",
};

const DARK: ThemePalette = {
  canvas: "#14181f",
  surface: "#1b2029",
  raised: "#232a35",
  line: "#2f3744",
  ink: "#e6e9ef",
  muted: "#a3acba",
  faint: "#717c8c",
  accent: "#6b9ee0",
  accentInk: "#0d1420",
  sidebar: "#171b23",
  sidebarInk: "#e6e9ef",
  sidebarMuted: "#a3acba",
  sidebarActive: "#242d3b",
  titlebar: "#11151b",
  danger: "#f0716a",
  ok: "#4cc38a",
  warn: "#e0a03a",
};

const SOBER: ProductVisualTheme = {
  fontSans: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
  fontDisplay: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
  radius: "6px",
  light: LIGHT,
  dark: DARK,
};

/* ------------------------------ Santé ------------------------------ */

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Mixes colour a into b: t = 0 gives b, t = 1 gives a. */
function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hex(a);
  const [r2, g2, b2] = hex(b);
  const c = (x: number, y: number) => Math.round(x * t + y * (1 - t)).toString(16).padStart(2, "0");
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`;
}

/**
 * Medical look for the health editions: clinical white surfaces, a cool tinted
 * canvas, a coloured sidebar in the edition's care colour and softer corners.
 */
function medical(accent: string, darkAccent: string): ProductVisualTheme {
  return {
    look: "medical",
    fontSans: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    fontDisplay: '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif',
    radius: "10px",
    light: {
      canvas: mix(accent, "#f7fafb", 0.05),
      surface: "#ffffff",
      raised: mix(accent, "#ffffff", 0.07),
      line: mix(accent, "#e3e9ec", 0.12),
      ink: "#14232b",
      muted: "#4f6470",
      faint: "#8a9ba5",
      accent,
      accentInk: "#ffffff",
      sidebar: mix(accent, "#0b1a20", 0.78),
      sidebarInk: "#f2fbfa",
      sidebarMuted: mix("#ffffff", accent, 0.72),
      sidebarActive: mix("#ffffff", accent, 0.16),
      titlebar: mix(accent, "#0b1a20", 0.86),
      danger: "#c0262d",
      ok: "#13804b",
      warn: "#a65b00",
    },
    dark: {
      canvas: mix(darkAccent, "#0d1417", 0.05),
      surface: mix(darkAccent, "#131c20", 0.05),
      raised: mix(darkAccent, "#1a252a", 0.08),
      line: mix(darkAccent, "#263238", 0.12),
      ink: "#e5eef1",
      muted: "#a2b3bb",
      faint: "#6f828c",
      accent: darkAccent,
      accentInk: "#06161a",
      sidebar: mix(darkAccent, "#0a1215", 0.16),
      sidebarInk: "#e5eef1",
      sidebarMuted: "#a2b3bb",
      sidebarActive: mix(darkAccent, "#0a1215", 0.3),
      titlebar: "#091013",
      danger: "#f27474",
      ok: "#4fcf8e",
      warn: "#e8a641",
    },
  };
}

export const PRODUCT_THEMES: Record<ProductId, ProductVisualTheme> = {
  clinic: medical("#0f766e", "#2dd4bf"),
  dental: medical("#0e7490", "#38bdf8"),
  pharmacy: medical("#15803d", "#4ade80"),
  vet: medical("#047857", "#34d399"),
  lab: medical("#4338ca", "#818cf8"),
  physio: medical("#0369a1", "#38bdf8"),
  pos: SOBER,
  stock: SOBER,
  invoice: SOBER,
  erp: SOBER,
  crm: SOBER,
  hr: SOBER,
  finance: SOBER,
  payroll: SOBER,
};

export function applyVisualTheme(productId: string, mode: "light" | "dark"): void {
  const theme = PRODUCT_THEMES[productId as ProductId] ?? PRODUCT_THEMES.erp;
  const palette = theme[mode];
  const root = document.documentElement;
  root.dataset.product = productId;
  root.dataset.theme = mode;
  root.dataset.look = theme.look ?? "sober";
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
  root.style.setProperty("--sv-font-sans", theme.fontSans);
  root.style.setProperty("--sv-font-display", theme.fontDisplay);
  root.style.setProperty("--sv-radius", theme.radius);
  root.style.setProperty("--sv-canvas", palette.canvas);
  root.style.setProperty("--sv-surface", palette.surface);
  root.style.setProperty("--sv-raised", palette.raised);
  root.style.setProperty("--sv-line", palette.line);
  root.style.setProperty("--sv-ink", palette.ink);
  root.style.setProperty("--sv-muted", palette.muted);
  root.style.setProperty("--sv-faint", palette.faint);
  root.style.setProperty("--sv-accent", palette.accent);
  root.style.setProperty("--sv-accent-ink", palette.accentInk);
  root.style.setProperty("--sv-sidebar", palette.sidebar);
  root.style.setProperty("--sv-sidebar-ink", palette.sidebarInk);
  root.style.setProperty("--sv-sidebar-muted", palette.sidebarMuted);
  root.style.setProperty("--sv-sidebar-active", palette.sidebarActive);
  root.style.setProperty("--sv-titlebar", palette.titlebar);
  root.style.setProperty("--sv-danger", palette.danger);
  root.style.setProperty("--sv-ok", palette.ok);
  root.style.setProperty("--sv-warn", palette.warn);
}
