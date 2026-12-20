/**
 * Solvaryn Licences — the vendor's license administration app.
 *
 * One administrator account issues the signed licenses of all eight Solvaryn
 * products. The Ed25519 private key never leaves this app: it is stored
 * encrypted (AES-256-GCM, key derived from the admin password with scrypt) and
 * only decrypted in memory while the administrator is signed in.
 */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, session, shell } from "electron";
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, scryptSync, sign, timingSafeEqual, verify } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { canonicalJson, encodeLicenseKey, type LicenseKind, type LicensePayload, type SignedLicense } from "../shared/license";
import { MODULE_IDS, MODULES, type ModuleId } from "../shared/modules";
import { translate } from "../shared/i18n";
import { LICENSE_PUBLIC_KEY } from "../electron/main/core/license-public-key";
import posManifest from "../products/pos/manifest.json";
import stockManifest from "../products/stock/manifest.json";
import invoiceManifest from "../products/invoice/manifest.json";
import erpManifest from "../products/erp/manifest.json";
import crmManifest from "../products/crm/manifest.json";
import hrManifest from "../products/hr/manifest.json";
import financeManifest from "../products/finance/manifest.json";
import payrollManifest from "../products/payroll/manifest.json";
import clinicManifest from "../products/clinic/manifest.json";
import dentalManifest from "../products/dental/manifest.json";
import pharmacyManifest from "../products/pharmacy/manifest.json";
import vetManifest from "../products/vet/manifest.json";
import labManifest from "../products/lab/manifest.json";
import physioManifest from "../products/physio/manifest.json";

const PRODUCTS = [erpManifest, posManifest, stockManifest, invoiceManifest, crmManifest, hrManifest, financeManifest, payrollManifest, clinicManifest, dentalManifest, pharmacyManifest, vetManifest, labManifest, physioManifest].map((m) => ({
  id: m.productId,
  name: m.productName,
  modules: m.enabledModules as ModuleId[],
}));

const SMOKE = !app.isPackaged ? process.env.SOLVARYN_ADMIN_SMOKE : undefined;
const dataDir = SMOKE ? join(SMOKE, "data") : join(app.getPath("appData"), "Solvaryn", "licences");
mkdirSync(dataDir, { recursive: true });
app.setPath("userData", dataDir);
if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging-(port|pipe)|inspect(-brk|-port)?|js-flags)\b/.test(a))) app.exit(1);
if (!app.requestSingleInstanceLock()) app.exit(0);
// French date inputs (dd/mm/yyyy) and number formats.
app.commandLine.appendSwitch("lang", "fr-FR");

/* ------------------------------- Storage ------------------------------- */

const db = new DatabaseSync(join(dataDir, "licences.db"));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS admin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  pw_salt BLOB NOT NULL, pw_hash BLOB NOT NULL,
  key_salt BLOB NOT NULL, key_iv BLOB NOT NULL, key_tag BLOB NOT NULL, key_cipher BLOB NOT NULL,
  public_key TEXT NOT NULL,
  failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL UNIQUE,
  customer TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  product_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  modules TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT,
  updates_until TEXT,
  machine_id TEXT,
  max_users INTEGER NOT NULL,
  price INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  signed TEXT NOT NULL,
  revoked_at TEXT,
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS licenses_customer ON licenses(customer);
CREATE TABLE IF NOT EXISTS journal (at TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
`);

const journal = (action: string, detail = "") => db.prepare("INSERT INTO journal (at, action, detail) VALUES (?, ?, ?)").run(new Date().toISOString(), action, detail);

interface AdminRow {
  name: string;
  pw_salt: Uint8Array;
  pw_hash: Uint8Array;
  key_salt: Uint8Array;
  key_iv: Uint8Array;
  key_tag: Uint8Array;
  key_cipher: Uint8Array;
  public_key: string;
  failed: number;
  locked_until: number;
}
const adminRow = () => db.prepare("SELECT * FROM admin WHERE id = 1").get() as AdminRow | undefined;

/* ------------------------------- Crypto -------------------------------- */

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Uint8Array) => scryptSync(password.normalize("NFKC"), salt, 32, SCRYPT);

function encryptKey(pem: string, password: string) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(password, salt), iv);
  const data = Buffer.concat([cipher.update(pem, "utf8"), cipher.final()]);
  return { salt, iv, tag: cipher.getAuthTag(), data };
}

function decryptKey(row: AdminRow, password: string): string {
  const decipher = createDecipheriv("aes-256-gcm", derive(password, row.key_salt), row.key_iv);
  decipher.setAuthTag(Buffer.from(row.key_tag));
  return Buffer.concat([decipher.update(Buffer.from(row.key_cipher)), decipher.final()]).toString("utf8");
}

const publicPemOf = (privatePem: string) => createPublicKey(createPrivateKey(privatePem)).export({ type: "spki", format: "pem" }).toString();
const samePublicKey = (a: string, b: string) => a.replace(/\s+/g, "") === b.replace(/\s+/g, "");

/** True when the private key signs licenses that the apps (built with LICENSE_PUBLIC_KEY) accept. */
function matchesApps(privatePem: string): boolean {
  const probe = Buffer.from("solvaryn-probe");
  return verify(null, probe, createPublicKey(LICENSE_PUBLIC_KEY), sign(null, probe, createPrivateKey(privatePem)));
}

/* ------------------------------- Session ------------------------------- */

let signingKey: string | null = null;
let lastActivity = 0;
const IDLE_MS = 15 * 60 * 1000;
setInterval(() => {
  if (signingKey && Date.now() - lastActivity > IDLE_MS) {
    signingKey = null;
    win?.webContents.send("admin:locked");
  }
}, 30_000).unref();

class UserError extends Error {}
const fail = (message: string): never => {
  throw new UserError(message);
};

function requireSession() {
  if (!signingKey) fail("Session expirée : reconnectez-vous.");
  lastActivity = Date.now();
}

function checkPassword(password: string) {
  if (typeof password !== "string" || password.length < 10) fail("Le mot de passe doit contenir au moins 10 caractères.");
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) fail("Le mot de passe doit contenir des lettres et des chiffres.");
}

/* ------------------------------ Licenses ------------------------------- */

interface IssueInput {
  customer: string;
  contact?: string;
  productId: string;
  kind: LicenseKind;
  modules: string[];
  days?: number;
  expiresAt?: string | null;
  updatesDays?: number;
  machineId?: string;
  maxUsers: number;
  price?: number | null;
  notes?: string;
}

function issue(input: IssueInput) {
  requireSession();
  const customer = String(input.customer ?? "").trim();
  if (customer.length < 2 || customer.length > 120) fail("Indiquez le nom du client (2 à 120 caractères).");
  const product = PRODUCTS.find((p) => p.id === input.productId) ?? fail("Choisissez un produit.");
  if (!["trial", "subscription", "lifetime"].includes(input.kind)) fail("Type de licence inconnu.");
  const modules = [...new Set(["core", ...(input.modules ?? [])])].filter((m): m is ModuleId => (MODULE_IDS as readonly string[]).includes(m));
  for (const m of modules) for (const dep of MODULES[m].dependsOn) if (!modules.includes(dep)) fail(`Le module « ${label(m)} » nécessite « ${label(dep)} ».`);
  const maxUsers = Math.trunc(Number(input.maxUsers));
  if (!(maxUsers >= 1 && maxUsers <= 500)) fail("Nombre d'utilisateurs : entre 1 et 500.");
  const machineRaw = String(input.machineId ?? "").trim().toUpperCase();
  if (machineRaw && !/^[0-9A-F]{8}(-[0-9A-F]{8}){3}$/.test(machineRaw)) fail("ID machine invalide : format XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX (page Licence de l'application du client).");

  const now = new Date();
  const addDays = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString();
  let expiresAt: string | null = null;
  let updatesUntil: string | null = null;
  if (input.kind === "lifetime") {
    updatesUntil = addDays(Math.max(0, Math.trunc(Number(input.updatesDays ?? 365))));
  } else if (input.expiresAt) {
    const d = new Date(`${input.expiresAt}T23:59:59`);
    if (Number.isNaN(d.getTime()) || d <= now) fail("La date d'expiration doit être dans le futur.");
    expiresAt = d.toISOString();
  } else {
    const days = Math.trunc(Number(input.days ?? (input.kind === "trial" ? 30 : 365)));
    if (!(days >= 1 && days <= 3660)) fail("Durée : entre 1 et 3660 jours.");
    expiresAt = addDays(days);
  }

  const payload: LicensePayload = {
    v: 1,
    licenseId: `LIC-${randomUUID().slice(0, 8).toUpperCase()}`,
    customer,
    productId: product.id,
    modules,
    kind: input.kind,
    issuedAt: now.toISOString(),
    expiresAt,
    updatesUntil,
    maxUsers,
    machineId: machineRaw || null,
  };
  const signature = sign(null, Buffer.from(canonicalJson(payload), "utf8"), createPrivateKey(signingKey!)).toString("base64");
  const signed: SignedLicense = { payload, signature };
  // Self-check with the key the apps embed: never hand out a license they would refuse.
  if (!verify(null, Buffer.from(canonicalJson(payload), "utf8"), createPublicKey(LICENSE_PUBLIC_KEY), Buffer.from(signature, "base64"))) {
    fail("La clé de signature ne correspond pas à celle des applications : licence non créée.");
  }
  const price = input.price == null || input.price === ("" as unknown) ? null : Math.max(0, Math.round(Number(input.price) * 100));
  const id = randomUUID();
  db.prepare(
    `INSERT INTO licenses (id, license_id, customer, contact, product_id, kind, modules, issued_at, expires_at, updates_until, machine_id, max_users, price, notes, signed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    payload.licenseId,
    customer,
    String(input.contact ?? "").trim().slice(0, 200),
    product.id,
    payload.kind,
    JSON.stringify(modules),
    payload.issuedAt,
    expiresAt,
    updatesUntil,
    payload.machineId,
    maxUsers,
    price,
    String(input.notes ?? "").slice(0, 2000),
    JSON.stringify(signed),
  );
  journal("license.issue", `${payload.licenseId} ${product.name} — ${customer}`);
  return getLicense(id);
}

function label(m: ModuleId) {
  return translate("fr", `module.${m}.name`);
}

function rowOut(r: Record<string, any>) {
  const signed = JSON.parse(r.signed) as SignedLicense;
  const now = Date.now();
  const status = r.revoked_at ? "revoked" : r.expires_at && Date.parse(r.expires_at) < now ? "expired" : "active";
  return {
    id: r.id,
    licenseId: r.license_id,
    customer: r.customer,
    contact: r.contact,
    productId: r.product_id,
    productName: PRODUCTS.find((p) => p.id === r.product_id)?.name ?? r.product_id,
    kind: r.kind,
    modules: JSON.parse(r.modules) as string[],
    issuedAt: r.issued_at,
    expiresAt: r.expires_at,
    updatesUntil: r.updates_until,
    machineId: r.machine_id,
    maxUsers: r.max_users,
    price: r.price,
    notes: r.notes,
    revokedAt: r.revoked_at,
    revokeReason: r.revoke_reason,
    status,
    key: encodeLicenseKey(signed),
    json: JSON.stringify(signed, null, 2),
  };
}

function getLicense(id: string) {
  const r = db.prepare("SELECT * FROM licenses WHERE id = ?").get(String(id)) as Record<string, any> | undefined;
  return r ? rowOut(r) : fail("Licence introuvable.");
}

/* ------------------------------ IPC methods ----------------------------- */

type Handler = (payload: any) => unknown | Promise<unknown>;
const methods: Record<string, Handler> = {
  "app.status": () => {
    const a = adminRow();
    return {
      setup: !a,
      signedIn: Boolean(signingKey),
      name: a?.name ?? null,
      version: app.getVersion(),
      dataDir,
      appsKeyFingerprint: fingerprint(LICENSE_PUBLIC_KEY),
    };
  },

  "app.setup": async ({ name, password, keyMode, pemPath }: { name: string; password: string; keyMode: "import" | "generate"; pemPath?: string }) => {
    if (adminRow()) fail("L'administrateur existe déjà.");
    const n = String(name ?? "").trim();
    if (n.length < 2) fail("Indiquez votre nom.");
    checkPassword(password);
    let pem: string;
    if (keyMode === "generate") {
      pem = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    } else {
      if (!pemPath) fail("Choisissez le fichier de clé privée (private-key.pem).");
      try {
        pem = readFileSync(pemPath!, "utf8");
        createPrivateKey(pem);
      } catch {
        return fail("Ce fichier n'est pas une clé privée valide.");
      }
      if (!matchesApps(pem)) fail("Cette clé ne correspond pas à celle intégrée aux 8 applications : les licences seraient refusées.");
    }
    const salt = randomBytes(16);
    const enc = encryptKey(pem, password);
    db.prepare(
      `INSERT INTO admin (id, name, pw_salt, pw_hash, key_salt, key_iv, key_tag, key_cipher, public_key, created_at) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(n, salt, derive(password, salt), enc.salt, enc.iv, enc.tag, enc.data, publicPemOf(pem), new Date().toISOString());
    signingKey = pem;
    lastActivity = Date.now();
    journal("admin.setup", keyMode);
    return { matchesApps: matchesApps(pem) };
  },

  "app.login": ({ password }: { password: string }) => {
    const a = adminRow() ?? fail("Aucun administrateur.");
    if (a.locked_until > Date.now()) fail(`Trop d'essais : réessayez dans ${Math.ceil((a.locked_until - Date.now()) / 60000)} min.`);
    const ok = timingSafeEqual(derive(String(password ?? ""), a.pw_salt), Buffer.from(a.pw_hash));
    if (!ok) {
      const failed = a.failed + 1;
      db.prepare("UPDATE admin SET failed = ?, locked_until = ? WHERE id = 1").run(failed >= 5 ? 0 : failed, failed >= 5 ? Date.now() + 5 * 60_000 : 0);
      journal("admin.login.failed");
      fail("Mot de passe incorrect.");
    }
    db.prepare("UPDATE admin SET failed = 0, locked_until = 0 WHERE id = 1").run();
    signingKey = decryptKey(a, password);
    lastActivity = Date.now();
    journal("admin.login");
    return { name: a.name, matchesApps: matchesApps(signingKey) };
  },

  "app.logout": () => {
    signingKey = null;
    return true;
  },

  "app.changePassword": ({ current, next }: { current: string; next: string }) => {
    requireSession();
    const a = adminRow()!;
    if (!timingSafeEqual(derive(String(current ?? ""), a.pw_salt), Buffer.from(a.pw_hash))) fail("Mot de passe actuel incorrect.");
    checkPassword(next);
    const salt = randomBytes(16);
    const enc = encryptKey(signingKey!, next);
    db.prepare("UPDATE admin SET pw_salt = ?, pw_hash = ?, key_salt = ?, key_iv = ?, key_tag = ?, key_cipher = ? WHERE id = 1").run(salt, derive(next, salt), enc.salt, enc.iv, enc.tag, enc.data);
    journal("admin.password");
    return true;
  },

  "catalog.products": () => PRODUCTS,
  "catalog.modules": () => MODULE_IDS.map((id) => ({ id, name: label(id), dependsOn: MODULES[id].dependsOn, required: Boolean(MODULES[id].required) })),

  "license.issue": (input: IssueInput) => issue(input),
  "license.get": ({ id }: { id: string }) => {
    requireSession();
    return getLicense(id);
  },
  "license.list": ({ search = "", productId = "", status = "" }: { search?: string; productId?: string; status?: string }) => {
    requireSession();
    const where: string[] = [];
    const params: string[] = [];
    if (search) {
      where.push("(customer LIKE ? OR license_id LIKE ? OR machine_id LIKE ? OR contact LIKE ?)");
      params.push(...Array(4).fill(`%${String(search).slice(0, 80)}%`));
    }
    if (productId) {
      where.push("product_id = ?");
      params.push(String(productId));
    }
    const rows = (db.prepare(`SELECT * FROM licenses ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY issued_at DESC LIMIT 2000`).all(...params) as Record<string, any>[]).map(rowOut);
    return status ? rows.filter((r) => r.status === status) : rows;
  },
  "license.stats": () => {
    requireSession();
    const rows = (db.prepare("SELECT * FROM licenses").all() as Record<string, any>[]).map(rowOut);
    const byProduct = PRODUCTS.map((p) => ({ id: p.id, name: p.name, count: rows.filter((r) => r.productId === p.id && r.status === "active").length }));
    const soon = Date.now() + 30 * 86_400_000;
    return {
      total: rows.length,
      active: rows.filter((r) => r.status === "active").length,
      expired: rows.filter((r) => r.status === "expired").length,
      revoked: rows.filter((r) => r.status === "revoked").length,
      expiringSoon: rows.filter((r) => r.status === "active" && r.expiresAt && Date.parse(r.expiresAt) < soon).length,
      customers: new Set(rows.map((r) => r.customer.toLowerCase())).size,
      revenue: rows.filter((r) => r.status !== "revoked").reduce((s, r) => s + (r.price ?? 0), 0),
      byProduct,
    };
  },
  "license.revoke": ({ id, reason }: { id: string; reason: string }) => {
    requireSession();
    const r = getLicense(id);
    if (r.revokedAt) fail("Licence déjà révoquée.");
    db.prepare("UPDATE licenses SET revoked_at = ?, revoke_reason = ? WHERE id = ?").run(new Date().toISOString(), String(reason ?? "").slice(0, 500), r.id);
    journal("license.revoke", `${r.licenseId} — ${reason}`);
    return getLicense(id);
  },
  "license.copyKey": ({ id }: { id: string }) => {
    requireSession();
    clipboard.writeText(getLicense(id).key);
    return true;
  },
  "license.saveFile": async ({ id }: { id: string }) => {
    requireSession();
    const r = getLicense(id);
    const target = await dialog.showSaveDialog(win!, {
      defaultPath: join(app.getPath("documents"), `${r.licenseId}-${r.customer.replace(/[^\w-]+/g, "_")}.lic`),
      filters: [{ name: "Licence Solvaryn", extensions: ["lic"] }],
    });
    if (target.canceled || !target.filePath) return null;
    writeFileSync(target.filePath, r.json);
    journal("license.file", r.licenseId);
    return target.filePath;
  },
  "license.exportCsv": async () => {
    requireSession();
    const rows = methods["license.list"]({}) as ReturnType<typeof rowOut>[];
    const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = ["Licence", "Client", "Contact", "Produit", "Type", "Modules", "Émise le", "Expire le", "ID machine", "Utilisateurs", "Prix", "Statut", "Notes"];
    const lines = rows.map((r) =>
      [r.licenseId, r.customer, r.contact, r.productName, r.kind, r.modules.join(" "), r.issuedAt.slice(0, 10), r.expiresAt?.slice(0, 10) ?? "", r.machineId ?? "", r.maxUsers, r.price == null ? "" : (r.price / 100).toFixed(2), r.status, r.notes]
        .map(cell)
        .join(";"),
    );
    const target = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath("documents"), "licences-solvaryn.csv"), filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (target.canceled || !target.filePath) return null;
    writeFileSync(target.filePath, "\uFEFF" + [head.map(cell).join(";"), ...lines].join("\r\n"));
    return target.filePath;
  },
  "app.backup": async () => {
    requireSession();
    const target = await dialog.showSaveDialog(win!, {
      defaultPath: join(app.getPath("documents"), `licences-solvaryn-${new Date().toISOString().slice(0, 10)}.db`),
      filters: [{ name: "Base Solvaryn Licences", extensions: ["db"] }],
    });
    if (target.canceled || !target.filePath) return null;
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    copyFileSync(join(dataDir, "licences.db"), target.filePath);
    journal("admin.backup", target.filePath);
    return target.filePath;
  },
  "app.exportPublicKey": async () => {
    requireSession();
    const target = await dialog.showSaveDialog(win!, { defaultPath: join(app.getPath("documents"), "solvaryn-public-key.pem"), filters: [{ name: "PEM", extensions: ["pem"] }] });
    if (target.canceled || !target.filePath) return null;
    writeFileSync(target.filePath, adminRow()!.public_key);
    return target.filePath;
  },
  "app.keyInfo": () => {
    requireSession();
    const pub = adminRow()!.public_key;
    return { fingerprint: fingerprint(pub), matchesApps: samePublicKey(pub, LICENSE_PUBLIC_KEY) };
  },
  "app.journal": () => {
    requireSession();
    return db.prepare("SELECT at, action, detail FROM journal ORDER BY at DESC LIMIT 300").all();
  },
  "app.choosePem": async () => {
    const r = await dialog.showOpenDialog(win!, { properties: ["openFile"], filters: [{ name: "Clé privée", extensions: ["pem"] }] });
    return r.canceled ? null : r.filePaths[0];
  },
  "app.openDataDir": () => shell.openPath(dataDir),
};

function fingerprint(pem: string): string {
  const der = createPublicKey(pem).export({ type: "spki", format: "der" });
  return Buffer.from(der).subarray(-32).toString("hex").toUpperCase().slice(0, 16).replace(/(.{4})(?!$)/g, "$1 ");
}

ipcMain.handle("admin:call", async (event, method: string, payload: unknown) => {
  if (event.senderFrame?.url && !event.senderFrame.url.startsWith("file://")) return { ok: false, error: "Origine refusée." };
  const handler = Object.hasOwn(methods, method) ? methods[method] : undefined;
  if (!handler) return { ok: false, error: "Méthode inconnue." };
  try {
    return { ok: true, data: await handler(payload ?? {}) };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Erreur interne : " + (e instanceof Error ? e.message : String(e)) };
  }
});

/* -------------------------------- Window -------------------------------- */

let win: BrowserWindow | null = null;
app.on("second-instance", () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
app.on("web-contents-created", (_e, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  // Only the app's own page may be (re)loaded.
  contents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://") || !url.split(/[?#]/)[0].endsWith("/ui/index.html")) e.preventDefault();
  });
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  session.defaultSession.webRequest.onBeforeRequest((details, cb) => cb({ cancel: !/^(file|devtools|data):/.test(details.url) }));
  win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#f3f5f8",
    title: "Solvaryn Licences",
    icon: join(__dirname, "..", "build", "icon.ico"),
    show: false,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
    },
  });
  win.once("ready-to-show", () => win?.show());
  await win.loadFile(join(__dirname, "ui", "index.html"));
  if (SMOKE) {
    const { runAdminSmoke } = await import("./smoke");
    await runAdminSmoke(win, SMOKE, methods).catch((e) => console.error("admin smoke failed", e));
    app.quit();
  }
});
app.on("window-all-closed", () => app.quit());
