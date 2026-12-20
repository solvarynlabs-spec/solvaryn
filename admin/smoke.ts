/**
 * Self-test of the admin app (development only, SOLVARYN_ADMIN_SMOKE=<dir>):
 * creates the administrator with the project's key, issues a license for each
 * product, checks every license with the apps' own verification code, and
 * screenshots the screens.
 */
import type { BrowserWindow } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson, parseLicenseText } from "../shared/license";
import { verifyEd25519 } from "../electron/main/core/crypto";
import { LICENSE_PUBLIC_KEY } from "../electron/main/core/license-public-key";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runAdminSmoke(win: BrowserWindow, dir: string, methods: Record<string, (p: any) => any>) {
  const out = join(dir, "shots");
  mkdirSync(out, { recursive: true });
  const problems: string[] = [];
  const shot = async (name: string) => writeFileSync(join(out, `${name}.png`), (await win.webContents.capturePage()).toPNG());
  const js = (code: string) => win.webContents.executeJavaScript(code, true);

  await wait(800);
  await shot("00-setup");
  await methods["app.setup"]({ name: "Admin Solvaryn", password: "Licences-2026", keyMode: "import", pemPath: join(process.cwd(), "tools", "license", "private-key.pem") });

  // Bad inputs must be refused.
  for (const bad of [
    { customer: "", productId: "erp", kind: "subscription", modules: ["core"], maxUsers: 1 },
    { customer: "X SARL", productId: "erp", kind: "subscription", modules: ["core"], maxUsers: 1, machineId: "123" },
    { customer: "X SARL", productId: "erp", kind: "subscription", modules: ["pos"], maxUsers: 1 },
  ]) {
    try {
      await methods["license.issue"](bad);
      problems.push(`accepted invalid input ${JSON.stringify(bad)}`);
    } catch {
      /* expected */
    }
  }

  const products = (await methods["catalog.products"]({})) as { id: string; modules: string[] }[];
  for (const [i, p] of products.entries()) {
    const kind = (["subscription", "lifetime", "trial"] as const)[i % 3];
    const r = await methods["license.issue"]({ customer: `Client ${p.id.toUpperCase()} SARL`, contact: "0550 00 00 00", productId: p.id, kind, modules: p.modules, maxUsers: 3, machineId: i % 2 ? "" : "0A1B2C3D-4E5F6071-8293A4B5-C6D7E8F9", price: 25000 });
    const signed = parseLicenseText(r.key);
    if (!verifyEd25519(LICENSE_PUBLIC_KEY, canonicalJson(signed.payload), signed.signature)) problems.push(`${p.id}: signature refused by the apps' key`);
    if (signed.payload.productId !== p.id) problems.push(`${p.id}: wrong product`);
    if (JSON.stringify(parseLicenseText(r.json)) !== JSON.stringify(signed)) problems.push(`${p.id}: .lic and key differ`);
  }
  const list = await methods["license.list"]({});
  if (list.length !== products.length) problems.push(`list has ${list.length} rows`);
  await methods["license.revoke"]({ id: list[0].id, reason: "Test de révocation" });

  await js("location.reload()");
  await wait(1200);
  await shot("01-dashboard");
  const click = async (label: string, name: string) => {
    await js(`[...document.querySelectorAll('.nav button')].find((b) => b.textContent.includes(${JSON.stringify(label)}))?.click()`);
    await wait(700);
    await shot(name);
  };
  await click("Nouvelle licence", "02-new");
  await click("Licences émises", "03-list");
  await js(`document.querySelector('tr.click')?.click()`);
  await wait(600);
  await shot("04-detail");
  await js(`document.querySelector('.drawer-bg')?.remove()`);
  await click("Journal", "05-journal");
  await click("Paramètres", "06-settings");
  const text: string = await js("document.body.innerText");
  if (/Démarrage impossible|Erreur interne/.test(text)) problems.push("error on screen");

  writeFileSync(join(out, "problems.json"), JSON.stringify(problems, null, 2));
  console.log(`admin smoke done: ${problems.length} problem(s)`);
}
