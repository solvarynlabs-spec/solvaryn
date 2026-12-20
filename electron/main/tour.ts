/**
 * Explainer video tour (development only, SOLVARYN_TOUR=<dir>, unpackaged).
 * Fills a fresh database with a realistic sample company through the normal
 * calls, then plays a scripted walkthrough of the edition with captions, an
 * animated pointer and title cards, recording the page with MediaRecorder
 * (MP4 H.264) into <dir>/<product>.mp4. Never compiled into production builds.
 */
import { app, BrowserWindow } from "electron";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Helpers injected into the page: captions, title cards, pointer, typing, scanning. */
const PAGE_HELPERS = String.raw`
(() => {
  if (window.__tour) return;
  const css = (el, s) => (el.style.cssText = s, el);
  const layer = css(document.createElement("div"), "position:fixed;inset:0;pointer-events:none;z-index:2147483000;font-family:'Segoe UI Variable Display','Segoe UI',sans-serif");
  document.body.append(layer);
  const cap = css(document.createElement("div"), "position:absolute;left:50%;bottom:34px;transform:translateX(-50%);max-width:980px;padding:14px 26px;border-radius:14px;background:rgba(15,23,42,.92);color:#fff;font-size:21px;line-height:1.35;font-weight:500;text-align:center;box-shadow:0 10px 30px rgba(15,23,42,.35);opacity:0");
  layer.append(cap);
  const cursor = document.createElement("div");
  cursor.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 9.5-6.6 1.4L16.5 21l-3 1.4-4.1-8.1L4 18z" fill="#111827" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  css(cursor, "position:absolute;left:640px;top:420px;width:26px;height:26px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transition:none");
  layer.append(cursor);
  let cx = 640, cy = 420;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const byText = (text, sel = "button,a,[role=tab],label,li,th,td,div,span,p,h2") => {
    const t = text.toLowerCase();
    const all = [...document.querySelectorAll(sel)].filter((e) => visible(e) && !layer.contains(e));
    return all.find((e) => e.textContent.trim().toLowerCase() === t) || all.find((e) => (e.textContent || "").trim().toLowerCase().startsWith(t)) || null;
  };
  const find = (q) => (typeof q === "string" ? (q.startsWith("css:") ? document.querySelector(q.slice(4)) : byText(q)) : q);
  async function moveTo(el) {
    el.scrollIntoView({ block: "nearest", inline: "nearest" });
    await sleep(120);
    const r = el.getBoundingClientRect();
    const x = r.left + Math.min(r.width / 2, 60), y = r.top + r.height / 2;
    await cursor.animate([{ left: cx + "px", top: cy + "px" }, { left: x + "px", top: y + "px" }], { duration: 650, easing: "cubic-bezier(.3,.7,.2,1)", fill: "forwards" }).finished;
    cursor.style.left = x + "px"; cursor.style.top = y + "px"; cx = x; cy = y;
  }
  function ripple() {
    const d = css(document.createElement("div"), "position:absolute;width:34px;height:34px;border-radius:50%;border:3px solid rgba(31,79,143,.8);left:" + (cx - 17) + "px;top:" + (cy - 17) + "px");
    layer.append(d);
    d.animate([{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.5)", opacity: 0 }], { duration: 450 }).finished.then(() => d.remove());
  }
  const setValue = (el, v) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  window.__tour = {
    async caption(text, ms = 3200) {
      cap.textContent = text;
      await cap.animate([{ opacity: 0, transform: "translate(-50%,8px)" }, { opacity: 1, transform: "translate(-50%,0)" }], { duration: 300, fill: "forwards" }).finished;
      await sleep(ms);
    },
    async hideCaption() { await cap.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: "forwards" }).finished; },
    async card(title, subtitle, logo, ms = 3600) {
      const c = css(document.createElement("div"), "position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;background:linear-gradient(135deg,#0f2b52,#1f4f8f);color:#fff;opacity:0");
      c.innerHTML = '<img src="' + logo + '" style="width:110px;height:110px">';
      const h = css(document.createElement("div"), "font-size:46px;font-weight:600;letter-spacing:-.01em"); h.textContent = title;
      const s = css(document.createElement("div"), "font-size:22px;opacity:.85;max-width:900px;text-align:center"); s.textContent = subtitle;
      c.append(h, s); layer.append(c);
      await c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, fill: "forwards" }).finished;
      await sleep(ms);
      await c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" }).finished;
      c.remove();
    },
    async click(q) {
      const el = find(q); if (!el) return "missing:" + q;
      await moveTo(el); ripple(); await sleep(150);
      (el.closest("button,a,[role=tab],label,tr") || el).click();
      await sleep(500); return "ok";
    },
    async point(q) { const el = find(q); if (!el) return "missing:" + q; await moveTo(el); await sleep(300); return "ok"; },
    async type(q, text, per = 45) {
      const el = typeof q === "string" && !q.startsWith("css:") ? (byText(q, "label")?.querySelector("input,textarea,select") || null) : find(q);
      if (!el) return "missing:" + q;
      await moveTo(el); ripple(); el.focus();
      if (el instanceof HTMLSelectElement) { const o = [...el.options].find((o) => o.textContent.trim().startsWith(text)) || [...el.options].find((o) => o.value === text); if (o) setValue(el, o.value); await sleep(400); return "ok"; }
      setValue(el, "");
      for (const ch of String(text)) { setValue(el, el.value + ch); await sleep(per); }
      await sleep(250); return "ok";
    },
    async scan(code) {
      const t = document.activeElement || document.body;
      for (const k of String(code).split("").concat("Enter")) t.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      await sleep(700);
    },
    async key(k) { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); await sleep(500); },
    async go(hash) { await window.__tour.hideCaption(); location.hash = "#" + hash; await sleep(1400); },
    async scroll(y) { const m = document.querySelector("main") || document.scrollingElement; m.scrollBy({ top: y, behavior: "smooth" }); await sleep(900); },
    async escape() { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await sleep(500); },
  };
})();
`;

type Step = [method: string, ...args: unknown[]];

const today = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const period = () => today().slice(0, 7);

export async function runTour(win: BrowserWindow, dir: string, log: (m: string, e?: unknown) => void, productId: string): Promise<void> {
  mkdirSync(dir, { recursive: true });
  win.webContents.setBackgroundThrottling(false);
  if (win.isMaximized()) win.unmaximize();
  if (win.isFullScreen()) win.setFullScreen(false);
  win.setMinimumSize(800, 500);
  win.setContentSize(1280, 760);
  win.center();
  win.show();
  const js = <T = unknown>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>;
  const rpc = async (method: string, payload?: unknown) => {
    const r = await js<{ ok: boolean; data?: any; error?: any }>(`window.solvaryn.rpc(${JSON.stringify(method)}, ${JSON.stringify(payload ?? {})})`);
    if (!r.ok) log(`tour rpc ${method} failed: ${JSON.stringify(r.error).slice(0, 200)}`);
    return r.ok ? r.data : null;
  };

  await wait(2500);
  await rpc("auth.setup", { companyName: "SARL El Amel Distribution", adminName: "Karim Benali", email: "karim@elamel.dz", password: "Solvaryn-Video-2026", locale: "fr", currency: "DZD" });
  await js("location.reload()");
  await wait(2500);
  await rpc("company.save", { name: "SARL El Amel Distribution", legalForm: "SARL", address: "12 rue Didouche Mourad", city: "Alger", phone: "023 45 67 89", email: "contact@elamel.dz", nif: "000216001234567", rc: "16/00-1234567B21", nis: "000216123456789", ai: "16123456789" });
  const boot = await rpc("app.bootstrap");
  const active = new Set<string>(boot?.activeModules ?? []);
  await seed(rpc, active, log);
  await rpc("auth.savePreferences", { locale: "fr", theme: "light" });
  await js(`location.hash = "#/"; location.reload()`);
  await wait(3000);

  if (process.env.SOLVARYN_TOUR_SHOTS) {
    await js(PAGE_HELPERS);
    await js(`document.querySelector('div[style*="2147483000"]').style.visibility = "hidden"`);
    let k = 0;
    for (const [method, ...args] of SHOTS[productId] ?? []) {
      if (method === "shot") {
        await js(`[...document.querySelectorAll("span")].filter((d) => /^Version d'essai/.test(d.textContent || "")).forEach((d) => (d.parentElement.style.display = "none"))`).catch(() => undefined);
        await wait(700);
        const img = await win.webContents.capturePage();
        writeFileSync(join(dir, `${productId}-${++k}.png`), img.toPNG());
        continue;
      }
      const r = await js(`window.__tour.${method}(${args.map((a) => JSON.stringify(a)).join(",")})`).catch((e) => `error ${e}`);
      if (typeof r === "string" && r !== "ok") log(`tour shot step ${method} ${JSON.stringify(args).slice(0, 80)} -> ${r}`);
    }
    log(`tour ${productId}: ${k} shots`);
    return;
  }

  // Recording: frames of the app window are captured and drawn onto a canvas in
  // a hidden recorder window, which encodes them with MediaRecorder (MP4/H.264).
  // (Screen-capture APIs changed the page scale and cropped the view.)
  if (win.isMaximized()) win.unmaximize();
  win.setContentSize(1280, 760);
  await wait(600);
  await js(PAGE_HELPERS);
  // The sample company runs on the built-in trial: keep its banner out of the film.
  await js(`new MutationObserver(() => [...document.querySelectorAll("span")].filter((d) => /^Version d'essai/.test(d.textContent || "")).forEach((d) => (d.parentElement.style.display = "none"))).observe(document.body, { childList: true, subtree: true }); document.body.append(document.createComment("x"))`);

  const W = 1280, H = 760;
  const rec = new BrowserWindow({ show: false, width: W, height: H, webPreferences: { partition: "tour-recorder", backgroundThrottling: false } });
  await rec.loadURL("data:text/html,<canvas width=" + W + " height=" + H + "></canvas>");
  const rjs = <T = unknown>(code: string) => rec.webContents.executeJavaScript(code, true) as Promise<T>;
  await rjs(`(() => {
    const c = document.querySelector("canvas"), g = c.getContext("2d");
    const stream = c.captureStream(0), track = stream.getVideoTracks()[0];
    const mr = new MediaRecorder(stream, { mimeType: "video/mp4;codecs=avc1.640028", videoBitsPerSecond: 5000000 });
    const chunks = []; mr.ondataavailable = (e) => e.data.size && chunks.push(e.data); mr.start(1000);
    window.draw = async (b64) => {
      const bmp = await createImageBitmap(await (await fetch("data:image/jpeg;base64," + b64)).blob());
      g.drawImage(bmp, 0, 0, ${W}, ${H}); bmp.close(); track.requestFrame();
    };
    window.finish = async () => { const done = new Promise((r) => (mr.onstop = r)); mr.stop(); await done;
      window.video = new Uint8Array(await new Blob(chunks, { type: "video/mp4" }).arrayBuffer()); return window.video.length; };
    window.slice = (a, b) => { let s = ""; const v = window.video.subarray(a, b); for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode.apply(null, v.subarray(i, i + 0x8000)); return btoa(s); };
  })()`);

  let recording = true, frameCount = 0;
  const started = Date.now();
  const pump = (async () => {
    while (recording) {
      const t0 = Date.now();
      let img = await win.webContents.capturePage();
      const sz = img.getSize();
      if (sz.width !== W || sz.height !== H) img = img.resize({ width: W, height: H, quality: "good" });
      await rjs(`draw("${img.toJPEG(88).toString("base64")}")`);
      frameCount++;
      const spent = Date.now() - t0;
      if (spent < 40) await wait(40 - spent); // at most 25 fps
    }
  })();

  const steps = SCRIPTS[productId] ?? SCRIPTS.erp;
  const frames = join(dir, `${productId}-frames`);
  mkdirSync(frames, { recursive: true });
  let n = 0;
  for (const [method, ...args] of steps) {
    if (method === "caption") {
      // Frame for review, taken just after the caption appears.
      setTimeout(() => void win.webContents.capturePage().then((img) => writeFileSync(join(frames, `${String(++n).padStart(2, "0")}.png`), img.toPNG())), 900);
    }
    const r = await js(`window.__tour.${method}(${args.map((a) => JSON.stringify(a)).join(",")})`).catch((e) => `error ${e}`);
    if (typeof r === "string" && r !== "ok") log(`tour step ${method} ${JSON.stringify(args).slice(0, 80)} -> ${r}`);
  }

  recording = false;
  await pump;
  const secs = (Date.now() - started) / 1000;
  const size = await rjs<number>("finish()");
  const parts: Buffer[] = [];
  for (let at = 0; at < size; at += 4_000_000) parts.push(Buffer.from(await rjs<string>(`slice(${at}, ${Math.min(size, at + 4_000_000)})`), "base64"));
  rec.destroy();
  const file = join(dir, `${productId}.mp4`);
  writeFileSync(file, Buffer.concat(parts));
  log(`tour ${productId}: video ${file} (${(size / 1e6).toFixed(1)} MB, ${secs.toFixed(0)} s, ${(frameCount / secs).toFixed(1)} fps)`);
  void app;
}

/* ----------------------------- sample company ----------------------------- */

async function seed(rpc: (m: string, p?: unknown) => Promise<any>, active: Set<string>, log: (m: string) => void) {
  const save = async (resource: string, values: Record<string, unknown>) => (await rpc("resource.save", { resource, values }))?.id as string | undefined;
  const list = async (resource: string) => ((await rpc("resource.list", { resource, pageSize: 200 }))?.rows ?? []) as Record<string, any>[];
  const taxes = await list("tax_rates");
  const t19 = taxes.find((t) => t.rate === 1900)?.id ?? taxes[0]?.id;
  const t9 = taxes.find((t) => t.rate === 900)?.id ?? t19;

  const products: { id: string; name: string; price: number; rate: number }[] = [];
  if (active.has("catalog")) {
    const cats: Record<string, string | undefined> = {};
    for (const c of ["Alimentation", "Boissons", "Hygiène", "Papeterie", "Informatique"]) cats[c] = await save("categories", { name: c });
    const defs: [string, string, number, number, string][] = [
      ["Huile de tournesol 1L", "Alimentation", 280, 210, "6131000007919"],
      ["Semoule fine 5kg", "Alimentation", 520, 430, "6131000015838"],
      ["Café moulu 250g", "Alimentation", 390, 300, "6131000023757"],
      ["Eau minérale 1,5L", "Boissons", 35, 22, "6131000031676"],
      ["Jus d'orange 1L", "Boissons", 160, 115, "6131000039595"],
      ["Boisson gazeuse 33cl", "Boissons", 60, 40, "6131000047514"],
      ["Savon liquide 500ml", "Hygiène", 220, 150, "6131000055433"],
      ["Dentifrice 75ml", "Hygiène", 180, 120, "6131000063352"],
      ["Rame papier A4", "Papeterie", 750, 600, "6131000071271"],
      ["Stylo bille (boîte de 50)", "Papeterie", 900, 650, "6131000079190"],
      ["Clé USB 32 Go", "Informatique", 1400, 1050, "6131000087119"],
      ["Souris sans fil", "Informatique", 1600, 1150, "6131000095038"],
    ];
    for (const [i, [name, cat, price, cost, barcode]] of defs.entries()) {
      const food = cat === "Alimentation";
      const id = await save("products", { name, sku: `ART-${String(i + 1).padStart(3, "0")}`, barcode, categoryId: cats[cat], unit: "pcs", price: price * 100, cost: cost * 100, taxRateId: food ? t9 : t19, minStock: 10, trackStock: true });
      if (id) products.push({ id, name, price: price * 100, rate: food ? 900 : 1900 });
    }
  }
  if (active.has("stock")) {
    let wh = (await list("warehouses"))[0]?.id;
    wh ??= await save("warehouses", { name: "Dépôt principal", code: "DEP1" });
    const sup1 = await save("suppliers", { name: "Cevital Distribution", city: "Béjaïa", phone: "034 20 20 20" });
    await save("suppliers", { name: "Bureau Plus SARL", city: "Oran", phone: "041 33 44 55" });
    for (const [i, p] of products.entries()) {
      if (wh) await rpc("stock.moves.create", { date: daysAgo(45), kind: "in", productId: p.id, warehouseId: wh, quantity: i === 11 ? 4 : 120 + i * 9, unitCost: Math.round(p.price * 0.75), supplierId: sup1, reference: `BL-${2600 + i}` });
    }
  }
  const customers: string[] = [];
  if (active.has("invoice") || active.has("crm") || active.has("pos")) {
    for (const [name, city, kind] of [
      ["Hôtel El Djazair", "Alger", "company"],
      ["Pharmacie Ibn Sina", "Blida", "company"],
      ["Clinique Les Oliviers", "Tizi Ouzou", "company"],
      ["Entreprise Tassili SPA", "Sétif", "company"],
      ["Amina Haddad", "Alger", "individual"],
    ] as const) {
      const id = await save("customers", { name, city, kind, phone: "0550 12 34 56", nif: kind === "company" ? "000216009876543" : undefined });
      if (id) customers.push(id);
    }
  }
  if (active.has("pos") && products.length) {
    await rpc("pos.session.open", { openingFloat: 500000 });
    for (let i = 0; i < 9; i++) {
      const a = products[i % products.length];
      const b = products[(i * 5 + 3) % products.length];
      await rpc("pos.sale.create", { lines: [{ productId: a.id, quantity: 1 + (i % 3) }, { productId: b.id, quantity: 1 }], paymentMethod: i % 4 === 0 ? "card" : "cash", amountPaid: 1_000_000 });
    }
  }
  if (active.has("invoice") && customers.length && products.length) {
    for (let i = 0; i < 6; i++) {
      const lines = [0, 1, 2].map((k) => {
        const p = products[(i * 3 + k) % (products.length - 1)];
        return { productId: p.id, description: p.name, quantity: 5 + k * 3, unitPrice: p.price, discountBp: 0, taxRate: p.rate };
      });
      const inv = await rpc("invoice.save", { kind: "invoice", customerId: customers[i % customers.length], date: daysAgo(40 - i * 6), dueDate: daysAgo(10 - i * 6), paymentMethod: "transfer", lines });
      if (inv?.id) {
        const issued = await rpc("invoice.issue", { id: inv.id });
        if (issued && i % 3 !== 2) await rpc("invoice.payment.add", { invoiceId: inv.id, date: daysAgo(Math.max(0, 30 - i * 6)), amount: i % 3 === 0 ? issued.total ?? 100000 : Math.round((issued.total ?? 200000) / 2), method: "transfer" });
      }
    }
    await rpc("invoice.save", { kind: "quote", customerId: customers[2], date: today(), dueDate: daysAgo(-30), paymentMethod: "transfer", lines: [{ productId: products[8].id, description: products[8].name, quantity: 50, unitPrice: products[8].price, discountBp: 500, taxRate: 1900 }] });
  }
  if (active.has("crm")) {
    const stages = await list("pipeline_stages");
    for (const [i, [title, amount]] of ([["Équipement informatique — Clinique", 850000], ["Contrat annuel fournitures", 1200000], ["Renouvellement parc imprimantes", 460000], ["Dotation hôtel 2027", 2300000]] as const).entries()) {
      await save("opportunities", { title, customerId: customers[i % Math.max(1, customers.length)], stageId: stages[i % Math.max(1, stages.length)]?.id, amount: amount * 100, expectedClose: daysAgo(-20 - i * 10), status: "open" });
    }
    for (const [name, company] of [["Yacine Merabet", "Groupe Sonelgaz Est"], ["Nadia Belkacem", "École privée Ibn Khaldoun"], ["Rachid Ait Ali", "Superette Ait Ali"]]) await save("leads", { name, company, source: "website", status: "new", phone: "0661 22 33 44", estimatedValue: 25000000 });
    for (const [kind, subject, d] of [["call", "Relancer la clinique pour le devis", 0], ["meeting", "Rendez-vous Tassili SPA", 2], ["email", "Envoyer le catalogue 2027", 1]] as const) await save("activities", { kind, subject, dueDate: daysAgo(-d), customerId: customers[0] });
  }
  if (active.has("hr")) {
    const deps: string[] = [];
    for (const d of ["Direction", "Ventes", "Logistique"]) {
      const id = await save("departments", { name: d });
      if (id) deps.push(id);
    }
    const emps: string[] = [];
    for (const [i, [last, first, pos, salary]] of ([["Benali", "Karim", "Directeur", 180000], ["Haddad", "Samira", "Comptable", 95000], ["Boudiaf", "Mourad", "Commercial", 72000], ["Cherif", "Lina", "Caissière", 48000], ["Mansouri", "Omar", "Magasinier", 45000], ["Saidi", "Yasmine", "Assistante RH", 60000]] as const).entries()) {
      const id = await save("employees", { matricule: `EMP-${String(i + 1).padStart(3, "0")}`, lastName: last, firstName: first, gender: i % 2 ? "f" : "m", position: pos, departmentId: deps[Math.min(i, 2)] ?? deps[0], contractType: "cdi", status: "active", hireDate: daysAgo(400 + i * 90), baseSalary: salary * 100, phone: "0770 11 22 33" });
      if (id) emps.push(id);
    }
    const types = await list("leave_types");
    if (types[0] && emps[2]) await save("leave_requests", { employeeId: emps[2], leaveTypeId: types[0].id, startDate: daysAgo(-7), endDate: daysAgo(-11), reason: "Congé annuel" });
    if (types[0] && emps[3]) await save("leave_requests", { employeeId: emps[3], leaveTypeId: types[0].id, startDate: daysAgo(-20), endDate: daysAgo(-22), reason: "Événement familial" });
  }
  if (active.has("finance")) {
    let accounts = await list("finance_accounts");
    if (!accounts.length) {
      await save("finance_accounts", { name: "Caisse", kind: "cash", openingBalance: 15000000 });
      await save("finance_accounts", { name: "Banque BNA", kind: "bank", bankName: "BNA", openingBalance: 120000000 });
      accounts = await list("finance_accounts");
    }
    const acc = accounts[0]?.id;
    for (const [kind, label, amount, d] of [["expense", "Loyer du local", 8000000, 25], ["expense", "Électricité Sonelgaz", 1250000, 18], ["income", "Vente comptoir (hors caisse)", 3400000, 12], ["expense", "Carburant livraisons", 900000, 6], ["expense", "Internet Djezzy Pro", 450000, 3]] as const) {
      if (acc) await save("finance_transactions", { date: daysAgo(d), kind, accountId: acc, label, amount });
    }
  }
  if (active.has("payroll") && active.has("hr")) await rpc("payroll.run.create", { period: period() });
  log("tour: sample company ready");
}

/* -------------------------------- scripts -------------------------------- */

const intro = (name: string, tagline: string, logo: string): Step[] => [["card", name, tagline, `./branding/${logo}.svg`, 3200]];
const outro = (name: string): Step[] => [["hideCaption"], ["card", name, "Hors ligne · Français, English, العربية · Conçu pour l'Algérie (TVA, timbre, IRG, CNAS)", "./branding/" + name.split(" ")[1].toLowerCase().replace("rh", "hr").replace("invoice", "invoice") + ".svg", 3600]];

const SCRIPTS: Record<string, Step[]> = {
  pos: [
    ...intro("Solvaryn POS", "La caisse enregistreuse simple et rapide pour votre commerce", "pos"),
    ["caption", "Le tableau de bord résume les ventes du jour, du mois et la caisse ouverte.", 3800],
    ["go", "/pos"],
    ["caption", "L'écran Caisse : les produits sont classés par catégorie, avec le prix TTC et le stock.", 3800],
    ["click", "Boissons"],
    ["caption", "Un clic sur une catégorie filtre les produits.", 2600],
    ["click", "Tous"],
    ["caption", "Avec un lecteur code-barres, il suffit de scanner : l'article s'ajoute au panier.", 3200],
    ["scan", "6131000007919"],
    ["scan", "6131000023757"],
    ["scan", "6131000007919"],
    ["caption", "Scanner deux fois le même article augmente la quantité.", 3000],
    ["click", "Eau minérale 1,5L"],
    ["caption", "On peut aussi toucher un produit à l'écran.", 2600],
    ["caption", "Le total TTC est calculé automatiquement, TVA comprise. F9 ouvre l'encaissement.", 3600],
    ["key", "F9"],
    ["caption", "Choisissez le mode de paiement et le montant reçu : la monnaie à rendre s'affiche.", 4200],
    ["click", "Valider"],
    ["caption", "La vente est enregistrée, le stock mis à jour, et le ticket s'imprime sur l'imprimante de tickets.", 4200],
    ["escape"],
    ["go", "/pos/sales"],
    ["caption", "Tous les tickets sont conservés : réimpression, PDF ou remboursement en un clic.", 4000],
    ["go", "/pos/sessions"],
    ["caption", "Chaque session de caisse est clôturée avec comptage des espèces et calcul de l'écart.", 4000],
    ["go", "/settings"],
    ["click", "Imprimantes"],
    ["caption", "Paramètres › Imprimantes : choisissez l'imprimante de tickets (58 ou 80 mm) et l'impression automatique.", 4600],
    ...outro("Solvaryn POS"),
  ],
  stock: [
    ...intro("Solvaryn Stock", "Gérez vos produits, dépôts et inventaires en temps réel", "stock"),
    ["go", "/products"],
    ["caption", "Le catalogue : références, codes-barres, prix, TVA et stock de chaque produit.", 4000],
    ["click", "Nouveau"],
    ["caption", "Créer un produit ne prend que quelques secondes.", 2600],
    ["type", "Désignation", "Thé vert 100 sachets", 60],
    ["caption", "Nom, catégorie, prix, TVA, stock minimum : tout est vérifié avant l'enregistrement.", 3800],
    ["escape"],
    ["go", "/stock"],
    ["caption", "L'état du stock par dépôt, avec la valeur et les alertes de stock bas.", 4000],
    ["go", "/stock/moves"],
    ["caption", "Chaque entrée, sortie ou transfert est tracé : qui, quand, combien, à quel coût.", 4000],
    ["go", "/stock/inventories"],
    ["caption", "Les inventaires : comptez, comparez avec le théorique, validez les écarts.", 4000],
    ["go", "/warehouses"],
    ["caption", "Plusieurs dépôts ou magasins, chacun avec son propre stock.", 3200],
    ["go", "/suppliers"],
    ["caption", "Le fichier fournisseurs, relié aux entrées de marchandises.", 3200],
    ["go", "/reports"],
    ["click", "Valorisation du stock"],
    ["caption", "La valorisation du stock au coût moyen, exportable en Excel, CSV ou PDF.", 4000],
    ...outro("Solvaryn Stock"),
  ],
  invoice: [
    ...intro("Solvaryn Invoice", "Devis, factures et avoirs conformes, en quelques clics", "invoice"),
    ["go", "/invoices"],
    ["caption", "La liste des factures : statut, échéance, reste à payer. Les retards apparaissent en rouge.", 4200],
    ["go", "/invoices/new"],
    ["caption", "Nouvelle facture : choisissez le client…", 2800],
    ["type", "css:select", "Hôtel El Djazair"],
    ["caption", "…puis scannez les articles avec le lecteur code-barres, ou choisissez-les dans la liste.", 3800],
    ["scan", "6131000071271"],
    ["scan", "6131000071271"],
    ["scan", "6131000087119"],
    ["caption", "TVA 19 % ou 9 %, remises, droit de timbre en cas de paiement en espèces : tout est calculé.", 4400],
    ["click", "Enregistrer et émettre"],
    ["point", "Confirmer"],
    ["click", "Confirmer"],
    ["caption", "À l'émission, la facture reçoit son numéro légal définitif et ne peut plus être modifiée.", 4400],
    ["caption", "Imprimez-la en A4 ou en PDF, avec NIF, RC, NIS, AI et le montant en lettres.", 4200],
    ["go", "/quotes"],
    ["caption", "Les devis se transforment en facture en un clic une fois acceptés.", 3600],
    ["go", "/credit-notes"],
    ["caption", "Les avoirs annulent ou corrigent une facture sans jamais la supprimer.", 3600],
    ["go", "/customers"],
    ["caption", "Le fichier clients avec le solde de chacun.", 3000],
    ...outro("Solvaryn Invoice"),
  ],
  crm: [
    ...intro("Solvaryn CRM", "Suivez vos prospects et concluez plus de ventes", "crm"),
    ["go", "/crm/pipeline"],
    ["caption", "Le pipeline : chaque opportunité avance d'étape en étape jusqu'à la signature.", 4200],
    ["caption", "Le montant pondéré de chaque étape donne une prévision réaliste du chiffre d'affaires.", 4200],
    ["go", "/crm/leads"],
    ["caption", "Les prospects : origine, statut, valeur estimée. Un prospect qualifié devient client.", 4200],
    ["go", "/crm/activities"],
    ["caption", "Appels, rendez-vous, e-mails : les activités du jour et en retard sont signalées.", 4200],
    ["go", "/customers"],
    ["caption", "Chaque fiche client regroupe ses opportunités, activités et documents.", 3800],
    ...outro("Solvaryn CRM"),
  ],
  hr: [
    ...intro("Solvaryn RH", "Le dossier du personnel et les congés, simplement", "hr"),
    ["go", "/hr/employees"],
    ["caption", "Le fichier du personnel : matricule, poste, département, contrat, date d'embauche.", 4200],
    ["caption", "Les données sensibles (NIN, NSS, salaire) ne sont visibles que par les rôles autorisés.", 4200],
    ["go", "/hr/departments"],
    ["caption", "L'organisation par département.", 2800],
    ["go", "/hr/leaves"],
    ["caption", "Les demandes de congé : jours ouvrés calculés automatiquement, week-end vendredi-samedi.", 4400],
    ["caption", "Le responsable approuve ou refuse ; les soldes de congés sont mis à jour.", 4000],
    ["go", "/"],
    ["caption", "Le tableau de bord affiche l'effectif, les absents du jour et les demandes en attente.", 4000],
    ...outro("Solvaryn RH"),
  ],
  finance: [
    ...intro("Solvaryn Finance", "Votre trésorerie claire : caisse, banque et CCP", "finance"),
    ["go", "/finance"],
    ["caption", "La vue d'ensemble : solde de chaque compte, recettes et dépenses du mois.", 4200],
    ["scroll", 300],
    ["caption", "Les dépenses par catégorie montrent où part l'argent.", 3600],
    ["go", "/finance/transactions"],
    ["caption", "Toutes les opérations, avec recherche, filtres et export Excel.", 3800],
    ["click", "Nouvelle"],
    ["caption", "Saisir une dépense ou une recette : date, compte, catégorie, montant.", 3800],
    ["escape"],
    ["go", "/finance/accounts"],
    ["caption", "Caisse, banque, CCP : chaque compte avec son solde à jour.", 3600],
    ["go", "/reports"],
    ["caption", "Les rapports : chiffre d'affaires, TVA collectée, créances clients.", 4000],
    ...outro("Solvaryn Finance"),
  ],
  payroll: [
    ...intro("Solvaryn Payroll", "La paie algérienne : IRG, CNAS et bulletins en quelques minutes", "payroll"),
    ["go", "/payroll"],
    ["caption", "Chaque mois, une période de paie calcule automatiquement tous les bulletins.", 4200],
    ["click", "css:tbody tr"],
    ["caption", "Salaire de base, primes, absences : la CNAS (9 %) et l'IRG (barème 2022) sont appliqués.", 4600],
    ["caption", "Chaque bulletin peut être ajusté puis imprimé ou exporté en PDF.", 3800],
    ["caption", "Une fois validée, la paie est versée et enregistrée automatiquement dans la trésorerie.", 4200],
    ["go", "/payroll"],
    ["click", "Simulateur"],
    ["caption", "Le simulateur calcule le net à partir d'un brut, ou l'inverse.", 3800],
    ["escape"],
    ["go", "/settings"],
    ["click", "Paie"],
    ["caption", "Les taux et le barème IRG restent modifiables si la loi change.", 3800],
    ...outro("Solvaryn Payroll"),
  ],
  erp: [
    ...intro("Solvaryn ERP", "Toute votre entreprise dans une seule application", "erp"),
    ["caption", "Le tableau de bord réunit ventes, factures, trésorerie, stock et personnel.", 4200],
    ["scroll", 400],
    ["caption", "Ce qui demande votre attention : factures en retard, stock bas, congés à valider.", 4200],
    ["go", "/pos"],
    ["caption", "La caisse, avec lecteur code-barres et impression directe des tickets.", 3600],
    ["go", "/invoices"],
    ["caption", "La facturation conforme : devis, factures, avoirs, paiements.", 3400],
    ["go", "/stock"],
    ["caption", "Le stock en temps réel, mis à jour par chaque vente et chaque facture.", 3400],
    ["go", "/crm/pipeline"],
    ["caption", "Le CRM pour suivre vos opportunités.", 3000],
    ["go", "/hr/employees"],
    ["caption", "Les ressources humaines…", 2600],
    ["go", "/payroll"],
    ["caption", "…et la paie algérienne complète.", 2800],
    ["go", "/finance"],
    ["caption", "La trésorerie se remplit automatiquement : ventes, encaissements, salaires.", 3800],
    ["go", "/reports"],
    ["caption", "Des rapports exportables : chiffre d'affaires, TVA, créances, stock, paie.", 3800],
    ["go", "/admin/users"],
    ["caption", "Utilisateurs et rôles : chacun ne voit que ce qu'il doit voir.", 3600],
    ["go", "/admin/backups"],
    ["caption", "Sauvegardes automatiques et restauration en un clic. Vos données restent chez vous.", 4000],
    ["go", "/admin/license"],
    ["caption", "La licence s'active hors ligne avec la clé fournie par Solvaryn.", 3600],
    ...outro("Solvaryn ERP"),
  ],
};

/** Clean screenshots for the marketplace (SOLVARYN_TOUR_SHOTS=1). */
const SHOTS: Record<string, Step[]> = {
  pos: [["go", "/pos"], ["scan", "6131000007919"], ["scan", "6131000023757"], ["scan", "6131000007919"], ["scan", "6131000055433"], ["shot"], ["go", "/pos/sales"], ["shot"], ["go", "/"], ["shot"]],
  stock: [["go", "/stock"], ["shot"], ["go", "/products"], ["shot"], ["go", "/stock/moves"], ["shot"]],
  invoice: [["go", "/invoices"], ["shot"], ["go", "/invoices/new"], ["type", "css:select", "Hôtel El Djazair", 0], ["scan", "6131000071271"], ["scan", "6131000071271"], ["scan", "6131000087119"], ["shot"], ["go", "/quotes"], ["shot"]],
  crm: [["go", "/crm/pipeline"], ["shot"], ["go", "/crm/leads"], ["shot"], ["go", "/crm/activities"], ["shot"]],
  hr: [["go", "/hr/employees"], ["shot"], ["go", "/hr/leaves"], ["shot"], ["go", "/"], ["shot"]],
  finance: [["go", "/finance"], ["shot"], ["go", "/finance/transactions"], ["shot"], ["go", "/reports"], ["shot"]],
  payroll: [["go", "/payroll"], ["click", "css:tbody tr"], ["shot"], ["go", "/payroll"], ["shot"], ["go", "/settings"], ["click", "Paie"], ["shot"]],
  erp: [["go", "/"], ["shot"], ["go", "/reports"], ["shot"], ["go", "/admin/users"], ["shot"]],
};
