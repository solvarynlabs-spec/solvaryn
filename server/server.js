// Solvaryn API — commandes, paiement SofizPay, licences signées, espace client, mises à jour.
// Secrets lus dans les variables d'environnement (jamais dans le code) :
//   LICENSE_PRIVATE_KEY_B64  clé privée Ed25519 « en ligne » (PEM encodé en base64) — distincte de la clé maîtresse hors ligne
//   ADMIN_PASSWORD           mot de passe de la page /admin
//   DOWNLOAD_LINKS_B64       JSON {productId: url privée} encodé en base64
//   SOFIZPAY_ACCOUNT         clé PUBLIQUE du compte marchand (G...)
//   PUBLIC_BASE              ex. https://api.solvaryncareerdz.com
//   ALLOWED_ORIGINS          origines du site, séparées par des virgules
//   DB_HOST DB_PORT DB_NAME DB_USER DB_PASSWORD (MySQL)
import { createServer } from "node:http";
import { createPrivateKey, createPublicKey, randomBytes, randomUUID, sign, verify, timingSafeEqual, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG = JSON.parse(readFileSync(join(HERE, "catalog.json"), "utf8"));
const RELEASES = JSON.parse(readFileSync(join(HERE, "releases.json"), "utf8"));
const ADMIN_HTML = readFileSync(join(HERE, "admin.html"), "utf8");
const env = process.env;
const TVA = 0.19;
const SOFIZPAY_MAKE = "https://www.sofizpay.com/make-cib-transaction/";
const SOFIZPAY_CHECK = "https://www.sofizpay.com/cib-transaction-check/";
const SOFIZPAY_WEBHOOK_KEY = "-----BEGIN PUBLIC KEY-----\nMIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1N+bDPxpqeB9QB0affr/\n02aeRXAAnqHuLrgiUlVNdXtF7t+2w8pnEg+m9RRlc+4YEY6UyKTUjVe6k7v2p8Jj\nUItk/fMNOEg/zY222EbqsKZ2mF4hzqgyJ3QHPXjZEEqABkbcYVv4ZyV2Wq0x0ykI\n+Hy/5YWKeah4RP2uEML1FlXGpuacnMXpW6n36dne3fUN+OzILGefeRpmpnSGO5+i\nJmpF2mRdKL3hs9WgaLSg6uQyrQuJA9xqcCpUmpNbIGYXN9QZxjdyRGnxivTE8awx\nTHV3WRcKrP2krz3ruRGF6yP6PVHEuPc0YDLsYjV5uhfs7JtIksNKhRRAQ16bAsj/\n9wIDAQAB\n-----END PUBLIC KEY-----";
const LICENSE_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAEobVlJ/QLtdfFdOZz5l3jMyH3lshPFXVpCehI72KQXE=\n-----END PUBLIC KEY-----\n";
const LICENSE_ONLINE_PUBLIC_KEY = "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAp3Tx3dXh7wZCjhcIY3oerVu8GBNz/z4FHpESJCHDTw8=\n-----END PUBLIC KEY-----\n";
const LICENSE_KEY_PREFIX = "SLV1-";
const PUBLIC_BASE = (env.PUBLIC_BASE || "https://api.solvaryncareerdz.com").replace(/\/+$/, "");
const ORIGINS = (env.ALLOWED_ORIGINS || "https://marketplace.solvaryncareerdz.com,https://solvarynlabs-spec.github.io").split(",").map((s) => s.trim()).filter(Boolean);

const b64 = (v) => (v ? Buffer.from(v, "base64").toString("utf8") : "");
const PRIVATE_KEY = env.LICENSE_PRIVATE_KEY_B64 ? createPrivateKey(b64(env.LICENSE_PRIVATE_KEY_B64)) : null;
const PUB_KEYS = [LICENSE_PUBLIC_KEY, LICENSE_ONLINE_PUBLIC_KEY].map((k) => createPublicKey(k));
const LINKS = (() => { try { return JSON.parse(b64(env.DOWNLOAD_LINKS_B64) || "{}"); } catch { return {}; } })();

/* ------------------------------------------------------------ base de données */
const pool = mysql.createPool({
  host: !env.DB_HOST || env.DB_HOST === "localhost" ? "127.0.0.1" : env.DB_HOST,
  port: Number(env.DB_PORT || 3306),
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  connectionLimit: 5,
  dateStrings: true,
});
const q = async (sql, params = []) => (await pool.execute(sql, params))[0];
let schemaReady = null;
function ensureSchema() {
  schemaReady ??= q(`CREATE TABLE IF NOT EXISTS orders (
    ref VARCHAR(32) PRIMARY KEY,
    token CHAR(43) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    product VARCHAR(20) NOT NULL,
    lic VARCHAR(12) NOT NULL,
    seats INT NOT NULL,
    ht INT NOT NULL, tva INT NOT NULL, ttc INT NOT NULL,
    method VARCHAR(10) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    name VARCHAR(80) NOT NULL, tel VARCHAR(20) NOT NULL, tel_key VARCHAR(12) NOT NULL,
    email VARCHAR(80) NULL, nif VARCHAR(20) NULL, wilaya VARCHAR(40) NULL,
    cib_id VARCHAR(40) NULL, payment_url TEXT NULL,
    paid_at DATETIME NULL, paid_via VARCHAR(40) NULL,
    license_id VARCHAR(24) NULL, license_text MEDIUMTEXT NULL, notes TEXT NULL,
    INDEX (cib_id), INDEX (tel_key), INDEX (status)
  ) CHARACTER SET utf8mb4`).catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
}

/* ------------------------------------------------------------ utilitaires */
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}
const toB64Url = (s) => Buffer.from(s, "utf8").toString("base64url");
const telKey = (tel) => { const d = String(tel || "").replace(/\D/g, ""); return d.slice(-9); };
const clean = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, max) : "");
const safeEqual = (a, b) => { const x = createHash("sha256").update(String(a)).digest(), y = createHash("sha256").update(String(b)).digest(); return timingSafeEqual(x, y); };
const newRef = () => { const d = new Date(); const p = (n) => String(n).padStart(2, "0"); return `SLV-${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${randomBytes(4).toString("hex").toUpperCase()}`; };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

const buckets = new Map();
function limit(key, max, windowMs) {
  const now = Date.now(), b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { n: 1, reset: now + windowMs }); return; }
  if (++b.n > max) throw new HttpError(429, "Trop de tentatives. Réessayez dans quelques minutes.");
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();

/* ------------------------------------------------------------ licences */
function issueLicense(order) {
  if (!PRIVATE_KEY) throw new Error("LICENSE_PRIVATE_KEY_B64 manquante");
  const product = CATALOG[order.product];
  const now = new Date();
  const add = (days) => new Date(now.getTime() + days * 86400000).toISOString();
  const payload = {
    v: 1,
    licenseId: `LIC-${randomUUID().slice(0, 8).toUpperCase()}`,
    customer: order.name,
    productId: order.product,
    modules: product.modules,
    kind: order.lic,
    issuedAt: now.toISOString(),
    expiresAt: order.lic === "lifetime" ? null : add(365),
    updatesUntil: order.lic === "lifetime" ? add(365) : null,
    maxUsers: Math.max(3, order.seats * 3),
    machineId: null,
  };
  const signature = sign(null, Buffer.from(canonicalJson(payload), "utf8"), PRIVATE_KEY).toString("base64");
  return { id: payload.licenseId, text: LICENSE_KEY_PREFIX + toB64Url(JSON.stringify({ payload, signature })) };
}
function readLicense(text) {
  const raw = String(text || "").trim(), compact = raw.replace(/\s+/g, "");
  const signed = compact.toUpperCase().startsWith(LICENSE_KEY_PREFIX)
    ? JSON.parse(Buffer.from(compact.slice(LICENSE_KEY_PREFIX.length), "base64url").toString("utf8"))
    : JSON.parse(raw);
  if (!signed?.payload || typeof signed.signature !== "string") return null;
  const msg = Buffer.from(canonicalJson(signed.payload), "utf8"), sig = Buffer.from(signed.signature, "base64");
  const ok = PUB_KEYS.some((k) => verify(null, msg, k, sig));
  return ok ? signed.payload : null;
}

async function markPaid(ref, via) {
  const [order] = await q("SELECT * FROM orders WHERE ref = ?", [ref]);
  if (!order || order.status === "paid") return order;
  if (order.status === "cancelled") return order;
  const lic = issueLicense(order);
  await q("UPDATE orders SET status = 'paid', paid_at = UTC_TIMESTAMP(), paid_via = ?, license_id = ?, license_text = ? WHERE ref = ? AND status = 'pending'", [via, lic.id, lic.text, ref]);
  return (await q("SELECT * FROM orders WHERE ref = ?", [ref]))[0];
}

/* ------------------------------------------------------------ SofizPay */
function verifySofizWebhook(p) {
  const sig = p?.signature_url_safe || p?.signature;
  if (typeof p?.message !== "string" || typeof sig !== "string" || !p.message || !sig) return false;
  const s = sig.replace(/-/g, "+").replace(/_/g, "/");
  const decoded = Buffer.from(s + "=".repeat((4 - (s.length % 4)) % 4), "base64");
  let ok = false;
  try { ok = verify("sha256", Buffer.from(p.message, "utf8"), SOFIZPAY_WEBHOOK_KEY, decoded); } catch { return false; }
  if (!ok) return false;
  const part = (v) => (typeof v === "string" ? v : Number.isInteger(v) ? String(v) : null);
  const status = part(p.payment_status), amount = part(p.amount), num = part(p.order_number);
  if (!status || !amount || !num) return false;
  return safeEqual(`cib${status}${amount}${num}`, p.message);
}
const amountMatches = (paid, ttc) => { const n = Number(paid); return n === ttc * 100 || n === ttc; };

async function checkSofiz(order) {
  if (!order.cib_id) return order;
  try {
    const u = new URL(SOFIZPAY_CHECK); u.searchParams.set("order_number", order.cib_id);
    const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return order;
    const d = await r.json();
    const data = d?.data ?? d;
    const status = String(data?.payment_status ?? data?.status ?? "").toLowerCase();
    const approved = (status === "success" || status === "paid" || status === "approved") && (data?.resp_code == null || String(data.resp_code) === "00");
    const amountOk = data?.amount == null || amountMatches(data.amount, order.ttc);
    if (approved && amountOk) return (await markPaid(order.ref, "sofizpay-check")) ?? order;
  } catch { /* SofizPay injoignable : on garde l'état actuel */ }
  return order;
}

/* ------------------------------------------------------------ vues */
function publicOrder(o) {
  const p = CATALOG[o.product];
  return {
    ref: o.ref, status: o.status, product: o.product, productName: p?.name, lic: o.lic, seats: o.seats,
    ht: o.ht, tva: o.tva, ttc: o.ttc, method: o.method, createdAt: o.created_at, paidAt: o.paid_at,
    license: o.status === "paid" ? o.license_text : null,
    downloadUrl: o.status === "paid" ? LINKS[o.product] || null : null,
  };
}

/* ------------------------------------------------------------ HTTP */
async function readBody(req, max = 32 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > max) throw new HttpError(413, "Requête trop grande."); chunks.push(c); }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  if ((req.headers["content-type"] || "").includes("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  try { return JSON.parse(text); } catch { throw new HttpError(400, "JSON invalide."); }
}
const ip = (req) => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
function cors(req, res) {
  const o = req.headers.origin;
  if (o && ORIGINS.includes(o)) { res.setHeader("Access-Control-Allow-Origin", o); res.setHeader("Vary", "Origin"); res.setHeader("Access-Control-Allow-Headers", "Content-Type"); res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS"); }
}
const send = (res, status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers }); res.end(JSON.stringify(body)); };
function requireAdmin(req) {
  limit(`admin:${ip(req)}`, 60, 10 * 60_000);
  const h = String(req.headers.authorization || "");
  const pass = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!env.ADMIN_PASSWORD || env.ADMIN_PASSWORD.length < 12 || !pass || !safeEqual(pass, env.ADMIN_PASSWORD)) {
    limit(`adminfail:${ip(req)}`, 8, 15 * 60_000);
    throw new HttpError(401, "Mot de passe incorrect.");
  }
}

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

route("GET", /^\/api\/health$/, async () => ({ ok: true, products: Object.keys(CATALOG).length, signing: Boolean(PRIVATE_KEY) }));

route("POST", /^\/api\/orders$/, async (req) => {
  limit(`order:${ip(req)}`, 12, 15 * 60_000);
  await ensureSchema();
  const b = await readBody(req);
  const product = CATALOG[b.product];
  if (!product) throw new HttpError(400, "Logiciel inconnu.");
  if (b.lic !== "subscription" && b.lic !== "lifetime") throw new HttpError(400, "Type de licence invalide.");
  const seats = Number(b.seats);
  if (!Number.isInteger(seats) || seats < 1 || seats > 500) throw new HttpError(400, "Nombre de postes invalide (1 à 500).");
  const method = ["sofizpay", "bank", "ccp"].includes(b.method) ? b.method : null;
  if (!method) throw new HttpError(400, "Mode de paiement invalide.");
  const name = clean(b.name, 80), tel = clean(b.tel, 20), email = clean(b.email, 80);
  if (name.length < 2) throw new HttpError(400, "Indiquez votre nom ou raison sociale.");
  if (telKey(tel).length < 9) throw new HttpError(400, "Numéro de téléphone invalide.");
  if (method === "sofizpay" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "L'e-mail est obligatoire pour payer par carte.");
  let back;
  try { back = new URL(String(b.returnUrl || "")); } catch { throw new HttpError(400, "Adresse de retour invalide."); }
  if (!ORIGINS.includes(back.origin)) throw new HttpError(400, "Adresse de retour non autorisée.");

  const ht = product.prices[b.lic] * seats, tva = Math.round(ht * TVA), ttc = ht + tva;
  const ref = newRef(), token = randomBytes(32).toString("base64url");
  await q("INSERT INTO orders (ref, token, product, lic, seats, ht, tva, ttc, method, name, tel, tel_key, email, nif, wilaya) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [ref, token, b.product, b.lic, seats, ht, tva, ttc, method, name, tel, telKey(tel), email || null, clean(b.nif, 20) || null, clean(b.wilaya, 40) || null]);

  let paymentUrl = null;
  if (method === "sofizpay") {
    if (!env.SOFIZPAY_ACCOUNT) throw new HttpError(503, "Paiement par carte indisponible.");
    back.search = ""; back.hash = ""; back.searchParams.set("commande", ref); back.searchParams.set("t", token);
    const u = new URL(SOFIZPAY_MAKE);
    for (const [k, v] of Object.entries({ account: env.SOFIZPAY_ACCOUNT, amount: String(ttc), full_name: name, phone: tel, email, memo: `${ref} ${product.name}`.slice(0, 60), return_url: back.href, webhook_url: `${PUBLIC_BASE}/api/sofizpay/webhook`, invoice_id: ref, language: "fr", redirect: "no" })) u.searchParams.set(k, v);
    let data;
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
      data = await r.json();
    } catch { throw new HttpError(502, "SofizPay ne répond pas. Réessayez ou choisissez un autre mode de paiement."); }
    paymentUrl = data?.payment_url ?? data?.cib_response?.formUrl ?? null;
    const cibId = data?.cib_transaction_id ?? data?.order_id ?? null;
    if (!paymentUrl || data?.status === "error" || data?.success === false) throw new HttpError(502, "SofizPay a refusé la création du paiement.");
    await q("UPDATE orders SET cib_id = ?, payment_url = ? WHERE ref = ?", [cibId ? String(cibId) : null, paymentUrl, ref]);
  }
  return { ref, token, ht, tva, ttc, paymentUrl };
});

route("GET", /^\/api\/orders\/([A-Z0-9-]{8,32})$/, async (req, m, url) => {
  limit(`view:${ip(req)}`, 60, 10 * 60_000);
  await ensureSchema();
  let [o] = await q("SELECT * FROM orders WHERE ref = ?", [m[1]]);
  if (!o || !safeEqual(url.searchParams.get("t") || "", o.token)) throw new HttpError(404, "Commande introuvable.");
  if (o.status === "pending" && o.method === "sofizpay") o = await checkSofiz(o);
  return publicOrder(o);
});

route("POST", /^\/api\/client$/, async (req) => {
  limit(`client:${ip(req)}`, 10, 15 * 60_000);
  await ensureSchema();
  const b = await readBody(req);
  const ref = clean(b.ref, 32).toUpperCase(), key = telKey(b.tel);
  if (!ref || key.length < 9) throw new HttpError(400, "Indiquez la référence et le téléphone de la commande.");
  let [o] = await q("SELECT * FROM orders WHERE ref = ? AND tel_key = ?", [ref, key]);
  if (!o) throw new HttpError(404, "Aucune commande ne correspond à cette référence et ce téléphone.");
  if (o.status === "pending" && o.method === "sofizpay") o = await checkSofiz(o);
  return publicOrder(o);
});

route("POST", /^\/api\/sofizpay\/webhook$/, async (req) => {
  await ensureSchema();
  const p = await readBody(req);
  if (!verifySofizWebhook(p)) throw new HttpError(400, "Signature invalide.");
  const [o] = await q("SELECT * FROM orders WHERE cib_id = ?", [String(p.order_number)]);
  if (!o) return { ok: true, ignored: "unknown order" };
  if (String(p.payment_status).toLowerCase() !== "success") {
    await q("UPDATE orders SET notes = CONCAT(COALESCE(notes,''), ?) WHERE ref = ?", [`\n${new Date().toISOString()} SofizPay: ${clean(String(p.payment_status), 30)} ${clean(String(p.resp_code_desc || ""), 60)}`, o.ref]);
    return { ok: true };
  }
  if (!amountMatches(p.amount, o.ttc)) {
    await q("UPDATE orders SET notes = CONCAT(COALESCE(notes,''), ?) WHERE ref = ?", [`\n${new Date().toISOString()} Montant SofizPay différent : ${clean(String(p.amount), 20)}`, o.ref]);
    return { ok: true, warning: "amount mismatch" };
  }
  await markPaid(o.ref, "sofizpay-webhook");
  return { ok: true };
});

/* -------- mises à jour (flux electron-updater « generic ») -------- */
function entitled(req, productId) {
  const raw = req.headers["x-solvaryn-license"];
  if (!raw) return false;
  let p;
  try { p = readLicense(String(raw)); } catch { return false; }
  if (!p || (p.productId !== productId && p.productId !== "bundle")) return false;
  const until = p.kind === "lifetime" ? p.updatesUntil : p.expiresAt;
  const rel = RELEASES[productId];
  // Licence à vie : droit aux versions publiées avant la fin de la période de mises à jour.
  return !until || new Date(until) >= new Date(rel?.releaseDate || Date.now());
}
route("GET", /^\/updates\/([a-z]+)\/latest\.yml$/, async (req, m) => {
  const rel = RELEASES[m[1]];
  if (!rel) throw new HttpError(404, "Inconnu.");
  return { __raw: `version: ${rel.version}\nfiles:\n  - url: ${rel.file}\n    sha512: ${rel.sha512}\n    size: ${rel.size}\npath: ${rel.file}\nsha512: ${rel.sha512}\nreleaseDate: '${rel.releaseDate}'\n`, type: "text/yaml; charset=utf-8" };
});
route("GET", /^\/updates\/([a-z]+)\/([A-Za-z0-9.-]+\.exe)$/, async (req, m) => {
  limit(`upd:${ip(req)}`, 30, 60 * 60_000);
  const rel = RELEASES[m[1]];
  if (!rel || rel.file !== m[2] || !LINKS[m[1]]) throw new HttpError(404, "Inconnu.");
  if (!entitled(req, m[1])) throw new HttpError(403, "Licence requise pour les mises à jour. Contactez Solvaryn.");
  return { __redirect: LINKS[m[1]] };
});

/* -------- administration -------- */
route("GET", /^\/admin\/?$/, async () => ({ __raw: ADMIN_HTML, type: "text/html; charset=utf-8", csp: true }));
route("GET", /^\/api\/admin\/orders$/, async (req, m, url) => {
  requireAdmin(req); await ensureSchema();
  const status = url.searchParams.get("status");
  const rows = status ? await q("SELECT * FROM orders WHERE status = ? ORDER BY created_at DESC LIMIT 300", [status]) : await q("SELECT * FROM orders ORDER BY created_at DESC LIMIT 300");
  return rows.map((o) => ({ ...publicOrder(o), name: o.name, tel: o.tel, email: o.email, nif: o.nif, wilaya: o.wilaya, paidVia: o.paid_via, licenseId: o.license_id, notes: o.notes }));
});
route("POST", /^\/api\/admin\/orders\/([A-Z0-9-]{8,32})\/(validate|cancel|delete)$/, async (req, m) => {
  requireAdmin(req); await ensureSchema();
  if (m[2] === "delete") { await q("DELETE FROM orders WHERE ref = ?", [m[1]]); return { ok: true }; }
  if (m[2] === "validate") { const o = await markPaid(m[1], "admin"); if (!o) throw new HttpError(404, "Commande introuvable."); return publicOrder(o); }
  await q("UPDATE orders SET status = 'cancelled' WHERE ref = ? AND status = 'pending'", [m[1]]);
  return { ok: true };
});

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  cors(req, res);
  if (req.method === "OPTIONS") { res.writeHead(204); return res.end(); }
  const r = routes.find((x) => x.method === req.method && x.pattern.test(url.pathname));
  if (!r) return send(res, 404, { error: "Introuvable." });
  try {
    const out = await r.handler(req, url.pathname.match(r.pattern), url);
    if (out?.__redirect) { res.writeHead(302, { Location: out.__redirect, "Cache-Control": "no-store" }); return res.end(); }
    if (out?.__raw !== undefined) {
      const h = { "Content-Type": out.type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
      if (out.csp) Object.assign(h, { "Content-Security-Policy": "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'", "X-Robots-Tag": "noindex" });
      res.writeHead(200, h); return res.end(out.__raw);
    }
    send(res, 200, out);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    console.error(new Date().toISOString(), req.method, url.pathname, e);
    send(res, 500, { error: "Erreur du serveur. Réessayez plus tard." });
  }
});
if (!env.SOLVARYN_API_NO_LISTEN) server.listen(Number(env.PORT || 3000), () => console.log(`Solvaryn API sur le port ${env.PORT || 3000}`));
export { issueLicense, readLicense, verifySofizWebhook, server };
