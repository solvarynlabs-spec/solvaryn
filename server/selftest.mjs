// Auto-test hors ligne (pas de base de données) : node selftest.mjs
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
process.env.SOLVARYN_API_NO_LISTEN = "1";
process.env.LICENSE_PRIVATE_KEY_B64 = Buffer.from(readFileSync(new URL("../tools/license/online-private-key.pem", import.meta.url))).toString("base64");
const { issueLicense, readLicense, verifySofizWebhook } = await import("./server.js");
let fail = 0;
const ok = (cond, label) => { console.log(`${cond ? "ok  " : "FAIL"} ${label}`); if (!cond) fail++; };

const lic = issueLicense({ product: "clinic", lic: "subscription", seats: 2, name: "Cabinet Test" });
ok(lic.text.startsWith("SLV1-"), "licence au format SLV1-");
const p = readLicense(lic.text);
ok(p && p.productId === "clinic" && p.modules.includes("clinic") && p.expiresAt, "licence lisible et signée");
const tampered = JSON.parse(Buffer.from(lic.text.slice(5), "base64url").toString());
tampered.payload.kind = "lifetime";
ok(readLicense(JSON.stringify(tampered)) === null, "licence modifiée refusée");

// Webhook : la vraie clé SofizPay est inconnue ici, on vérifie le refus des faux.
ok(!verifySofizWebhook({ message: "cibsuccess150000123", signature: "AAAA", payment_status: "success", amount: 150000, order_number: "123" }), "webhook à fausse signature refusé");
ok(!verifySofizWebhook({}), "webhook vide refusé");
const k = generateKeyPairSync("rsa", { modulusLength: 2048 });
const sig = sign("sha256", Buffer.from("cibsuccess150000123"), k.privateKey).toString("base64");
ok(!verifySofizWebhook({ message: "cibsuccess150000123", signature: sig, payment_status: "success", amount: 150000, order_number: "123" }), "webhook signé par une autre clé refusé");
console.log(lic.text.length, "caractères");
process.exit(fail ? 1 : 0);
