import { app, BrowserWindow, dialog, ipcMain, Menu, net, Notification, protocol, session, shell, type WebContents } from "electron";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { readFile } from "node:fs/promises";
import { createApp, type OutputPort, type PlatformPort, type SolvarynApp } from "./app";
import { LICENSE_ONLINE_PUBLIC_KEY, LICENSE_PUBLIC_KEY } from "./core/license-public-key";
import { AppError } from "./core/errors";
import { createUpdater } from "./updater";
import { formatDate, formatMoney } from "../../shared/calc";
import { translate } from "../../shared/i18n";
import type { ModuleId } from "../../shared/modules";
import posManifest from "../../products/pos/manifest.json";
import stockManifest from "../../products/stock/manifest.json";
import invoiceManifest from "../../products/invoice/manifest.json";
import erpManifest from "../../products/erp/manifest.json";
import crmManifest from "../../products/crm/manifest.json";
import hrManifest from "../../products/hr/manifest.json";
import financeManifest from "../../products/finance/manifest.json";
import payrollManifest from "../../products/payroll/manifest.json";
import clinicManifest from "../../products/clinic/manifest.json";
import dentalManifest from "../../products/dental/manifest.json";
import pharmacyManifest from "../../products/pharmacy/manifest.json";
import vetManifest from "../../products/vet/manifest.json";
import labManifest from "../../products/lab/manifest.json";
import physioManifest from "../../products/physio/manifest.json";

declare const __SOLVARYN_PRODUCT__: string;

const MANIFESTS: Record<string, typeof erpManifest> = {
  pos: posManifest,
  stock: stockManifest,
  invoice: invoiceManifest,
  erp: erpManifest,
  crm: crmManifest,
  hr: hrManifest,
  finance: financeManifest,
  payroll: payrollManifest,
  clinic: clinicManifest,
  dental: dentalManifest,
  pharmacy: pharmacyManifest,
  vet: vetManifest,
  lab: labManifest,
  physio: physioManifest,
};

const productId = process.env.SOLVARYN_PRODUCT && !app.isPackaged ? process.env.SOLVARYN_PRODUCT : __SOLVARYN_PRODUCT__;
const manifest = MANIFESTS[productId] ?? erpManifest;
const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? "";
const isDev = !app.isPackaged && Boolean(DEV_URL);
const APP_ORIGIN = "app://solvaryn";

// Data lives in %APPDATA%\Solvaryn\<Product>\ — one folder per product.
// An installed build never accepts debugging switches: they would let another
// local program drive the signed-in session.
if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging-(port|pipe)|inspect(-brk|-port)?|js-flags)\b/.test(a))) {
  app.exit(1);
}

// Development-only automation (self-test, video tour). Compiled out of production builds.
const DEV_TOOLS = process.env.NODE_ENV !== "production";
const SMOKE = DEV_TOOLS && !app.isPackaged ? process.env.SOLVARYN_SMOKE || process.env.SOLVARYN_TOUR : undefined;
const dataDir = SMOKE ? join(SMOKE, "data") : join(app.getPath("appData"), "Solvaryn", manifest.dataDir);
mkdirSync(dataDir, { recursive: true });
app.setPath("userData", dataDir);
app.setAppUserModelId(manifest.appId);
// Native date inputs follow the Chromium locale: use day/month/year, as in Algeria.
app.commandLine.appendSwitch("lang", "fr-FR");

/* -------------------------------- Logging -------------------------------- */

const logDir = join(dataDir, "logs");
mkdirSync(logDir, { recursive: true });
const logFile = join(logDir, "main.log");

function log(message: string, error?: unknown): void {
  try {
    if (existsSync(logFile) && statSync(logFile).size > 5 * 1024 * 1024) renameSync(logFile, `${logFile}.1`);
    const detail = error instanceof Error ? `\n${error.stack ?? error.message}` : error ? `\n${String(error)}` : "";
    appendFileSync(logFile, `[${new Date().toISOString()}] ${message}${detail}\n`);
  } catch {
    /* logging must never crash the app */
  }
  if (!app.isPackaged) console.log(message, error ?? "");
}

process.on("uncaughtException", (err) => log("uncaughtException", err));
process.on("unhandledRejection", (err) => log("unhandledRejection", err));

/* ---------------------------- Single instance ---------------------------- */

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false } },
]);

let mainWindow: BrowserWindow | null = null;
let solvaryn: SolvarynApp | null = null;
let online = net.isOnline();

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'self' data:",
  "frame-ancestors 'none'",
].join("; ");

function send(type: string, payload?: unknown): void {
  mainWindow?.webContents.send("solvaryn:event", { type, payload });
}

/* ------------------------------ Output port ------------------------------ */

function renderWindow(): BrowserWindow {
  return new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false, offscreen: false },
  });
}

async function loadHtml(win: BrowserWindow, html: string): Promise<void> {
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

const output: OutputPort = {
  async savePdf(html, defaultName, options) {
    const target = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: join(app.getPath("documents"), defaultName),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (target.canceled || !target.filePath) return null;
    const win = renderWindow();
    try {
      await loadHtml(win, html);
      const pdf = await win.webContents.printToPDF({
        printBackground: true,
        landscape: Boolean(options?.landscape),
        pageSize: options?.receipt ? { width: 3.15, height: 11.7 } : "A4",
        preferCSSPageSize: !options?.receipt,
      });
      writeFileSync(target.filePath, pdf);
      return target.filePath;
    } finally {
      win.destroy();
    }
  },
  async print(html, options) {
    const win = renderWindow();
    try {
      await loadHtml(win, html);
      const printOptions: Electron.WebContentsPrintOptions = { silent: false, printBackground: true };
      if (options?.deviceName) {
        // Chosen printer in Settings: print straight away, no dialog.
        const printers = await win.webContents.getPrintersAsync();
        if (!printers.some((p) => p.name === options.deviceName)) throw new AppError("BUSINESS_RULE", "printers.err.missing", { printer: options.deviceName });
        printOptions.silent = true;
        printOptions.deviceName = options.deviceName;
      }
      if (options?.receipt) {
        // Roll paper: page as wide as the roll and exactly as long as the ticket.
        const widthMm = options.receiptWidthMm === 58 ? 58 : 80;
        const heightPx = await win.webContents.executeJavaScript("document.documentElement.scrollHeight", true);
        const heightMm = Math.max(60, Math.ceil((Number(heightPx) * 25.4) / 96) + 8);
        printOptions.margins = { marginType: "none" };
        printOptions.pageSize = { width: widthMm * 1000, height: heightMm * 1000 };
      }
      return await new Promise<boolean>((resolvePrint, rejectPrint) => {
        win.webContents.print(printOptions, (success, reason) => {
          if (success || reason === "cancelled") resolvePrint(success);
          else rejectPrint(new AppError("BUSINESS_RULE", "printers.err.failed", { reason }));
        });
      });
    } finally {
      win.destroy();
    }
  },
  async listPrinters() {
    const list = await mainWindow!.webContents.getPrintersAsync();
    return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean((p as { isDefault?: boolean }).isDefault ?? (p.options as Record<string, string> | undefined)?.["is-default"] === "true") }));
  },
  async saveFile(data, defaultName, filter) {
    const target = await dialog.showSaveDialog(mainWindow!, {
      defaultPath: join(app.getPath("documents"), defaultName),
      filters: [filter],
    });
    if (target.canceled || !target.filePath) return null;
    writeFileSync(target.filePath, data);
    return target.filePath;
  },
  async chooseFile(filter) {
    const r = await dialog.showOpenDialog(mainWindow!, { properties: ["openFile"], filters: [filter] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  },
  async chooseDirectory() {
    const r = await dialog.showOpenDialog(mainWindow!, { properties: ["openDirectory", "createDirectory"] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  },
  async openPath(path) {
    await shell.openPath(path);
  },
};

const updater = createUpdater({
  log,
  // Default feed: the Solvaryn update server, one channel per product. A custom URL in Settings overrides it.
  feedUrl: async () => (solvaryn ? (await solvaryn.core.getSettings()).updateUrl : "") || `https://api.solvaryncareerdz.com/updates/${manifest.productId}`,
  licenseKey: async () => (solvaryn ? solvaryn.core.activeLicenseKey() : null),
  onStatus: (status) => send("update", status),
});

const platform: PlatformPort = {
  appVersion: app.getVersion(),
  dataDir,
  isOnline: () => online,
  checkForUpdates: () => updater.check(),
  installUpdate: () => updater.install(),
};

/* --------------------------------- Window -------------------------------- */

function isTrustedSender(contents: WebContents, frameUrl: string | undefined): boolean {
  if (!mainWindow || contents.id !== mainWindow.webContents.id) return false;
  if (!frameUrl) return false;
  return isDev ? frameUrl.startsWith(DEV_URL) : frameUrl.startsWith(`${APP_ORIGIN}/`);
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 660,
    show: false,
    frame: false,
    backgroundColor: "#f3f5f8",
    title: manifest.productName,
    icon: join(__dirname, "..", "build", "icon.ico"),
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow.once("ready-to-show", () => mainWindow?.show());
  mainWindow.on("maximize", () => send("window", { maximized: true }));
  mainWindow.on("unmaximize", () => send("window", { maximized: false }));
  mainWindow.webContents.on("render-process-gone", (_e, details) => {
    log(`renderer gone: ${details.reason}`);
    if (details.reason !== "clean-exit") mainWindow?.reload();
  });
  if (isDev) void mainWindow.loadURL(DEV_URL);
  else void mainWindow.loadURL(`${APP_ORIGIN}/index.html`);
}

/* ---------------------------------- Boot --------------------------------- */

function hardenSessions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.webRequest.onBeforeRequest((details, callback) => {
    // Only the app itself, the dev server and data/blob URLs may be loaded.
    const url = details.url;
    const allowed =
      url.startsWith(`${APP_ORIGIN}/`) ||
      url.startsWith("data:") ||
      url.startsWith("blob:") ||
      url.startsWith("devtools:") ||
      (isDev && (url.startsWith(DEV_URL) || url.startsWith(DEV_URL.replace("http", "ws"))));
    callback({ cancel: !allowed });
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-navigate", (event, url) => {
      const ok = isDev ? url.startsWith(DEV_URL) : url.startsWith(`${APP_ORIGIN}/`);
      if (!ok) event.preventDefault();
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) void shell.openExternal(url);
      return { action: "deny" };
    });
  });

  const distRoot = resolve(join(__dirname, "..", "dist"));
  protocol.handle("app", async (request) => {
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const file = normalize(join(distRoot, relative));
    if (!file.startsWith(distRoot + sep) && file !== distRoot) return new Response("Forbidden", { status: 403 });
    // Read from disk directly: no file:// request ever leaves this handler.
    const target = existsSync(file) && statSync(file).isFile() ? file : join(distRoot, "index.html");
    const body = await readFile(target);
    const headers = new Headers({
      "Content-Type": MIME[extname(target).toLowerCase()] ?? "application/octet-stream",
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache",
    });
    return new Response(body, { status: 200, headers });
  });
}

function registerIpc(app_: SolvarynApp): void {
  ipcMain.handle("solvaryn:rpc", async (event, name: unknown, payload: unknown) => {
    if (!isTrustedSender(event.sender, event.senderFrame?.url)) {
      log(`Rejected IPC from untrusted sender: ${event.senderFrame?.url ?? "?"}`);
      return { ok: false, error: { code: "FORBIDDEN", message: "error.forbidden" } };
    }
    return app_.router.dispatch(name, payload);
  });
  ipcMain.handle("solvaryn:window", (event, action: unknown) => {
    if (!isTrustedSender(event.sender, event.senderFrame?.url) || !mainWindow) return false;
    switch (action) {
      case "minimize":
        mainWindow.minimize();
        return true;
      case "toggleMaximize":
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
        return mainWindow.isMaximized();
      case "close":
        mainWindow.close();
        return true;
      case "isMaximized":
        return mainWindow.isMaximized();
      case "reload":
        mainWindow.webContents.reload();
        return true;
      default:
        return false;
    }
  });
}

function notifyOs(n: { title: string; body: string; level: string }): void {
  send("notification", n);
  if (!Notification.isSupported() || !solvaryn) return;
  void solvaryn.core.getSettings().then((settings) => {
    let body = n.body;
    try {
      const parsed = JSON.parse(n.body) as { key: string } & Record<string, unknown>;
      const params: Record<string, unknown> = { ...parsed };
      for (const [k, v] of Object.entries(params)) {
        if (k.endsWith("Amount") && typeof v === "number") params[k] = formatMoney(v, settings.currency, settings.locale);
        if (k.endsWith("Date") && typeof v === "string") params[k] = formatDate(v, settings.locale, settings.dateFormat);
      }
      body = translate(settings.locale, parsed.key, params);
    } catch {
      /* plain text */
    }
    new Notification({ title: translate(settings.locale, n.title), body }).show();
  });
}

app.whenReady().then(async () => {
  if (app.isPackaged) Menu.setApplicationMenu(null);
  hardenSessions();
  try {
    solvaryn = await createApp({
      dataFile: join(dataDir, manifest.database.filename),
      backupDir: join(dataDir, "backups"),
      product: {
        productId: manifest.productId,
        productName: manifest.productName,
        version: app.getVersion(),
        shippedModules: manifest.enabledModules as ModuleId[],
      },
      publicKeyPem: LICENSE_PUBLIC_KEY + LICENSE_ONLINE_PUBLIC_KEY,
      output,
      platform,
      onNotification: notifyOs,
      onSessionChanged: () => send("session"),
      logger: log,
    });
  } catch (error) {
    log("Startup failed", error);
    dialog.showErrorBox(manifest.productName, `Impossible d'ouvrir la base de données.\n${error instanceof Error ? error.message : String(error)}\n\n${logFile}`);
    app.quit();
    return;
  }
  registerIpc(solvaryn);
  createWindow();
  if (process.env.NODE_ENV !== "production" && SMOKE && mainWindow) {
    const win = mainWindow;
    win.webContents.once("did-finish-load", () => {
      const job = process.env.SOLVARYN_TOUR
        ? import("./tour").then((m) => m.runTour(win, SMOKE, log, manifest.productId))
        : import("./smoke").then((m) => m.runSmoke(win, join(SMOKE, "shots"), log));
      void job.catch((e) => log("dev automation failed", e)).finally(() => app.quit());
    });
  }

  const runJobs = () => solvaryn?.runJobs().catch((e) => log("jobs failed", e));
  setTimeout(runJobs, 15_000);
  setInterval(runJobs, 30 * 60_000);
  setInterval(() => {
    const now = net.isOnline();
    if (now !== online) {
      online = now;
      send("online", { online });
    }
  }, 10_000);
  setTimeout(() => void updater.checkSilently(), 60_000);
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  app.quit();
});

app.on("will-quit", () => {
  try {
    solvaryn?.core.db.checkpoint();
    solvaryn?.close();
  } catch (error) {
    log("close failed", error);
  }
});
