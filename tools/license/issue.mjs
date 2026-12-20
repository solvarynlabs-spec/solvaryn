// Issues a signed license file (vendor tool, requires the private key).
// Usage:
//   node tools/license/issue.mjs --product erp --customer "ACME SARL" --kind subscription \
//     --modules core,catalog,stock --days 365 [--machine XXXXXXXX-...] [--users 5] [--out file.lic]
import { createPrivateKey, randomUUID, sign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
}
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

const product = arg("product");
const customer = arg("customer");
const kind = arg("kind", "subscription");
const modules = (arg("modules", "") || "").split(",").filter(Boolean);
if (!product || !customer || modules.length === 0) {
  console.error("Missing --product, --customer or --modules.");
  process.exit(1);
}
const days = Number(arg("days", kind === "lifetime" ? "0" : "365"));
const now = new Date();
const add = (d) => new Date(now.getTime() + d * 86400000).toISOString();
const payload = {
  v: 1,
  licenseId: arg("id", `LIC-${randomUUID().slice(0, 8).toUpperCase()}`),
  customer,
  productId: product,
  modules,
  kind,
  issuedAt: now.toISOString(),
  expiresAt: kind === "lifetime" ? null : add(days),
  updatesUntil: kind === "lifetime" ? add(Number(arg("updates-days", "365"))) : null,
  maxUsers: Number(arg("users", "5")),
  machineId: arg("machine", null),
};
const key = createPrivateKey(readFileSync(arg("key", "tools/license/private-key.pem")));
const signature = sign(null, Buffer.from(canonicalJson(payload), "utf8"), key).toString("base64");
const out = arg("out", `${payload.licenseId}.lic`);
writeFileSync(out, JSON.stringify({ payload, signature }, null, 2));
console.log(`License written to ${out}`);
