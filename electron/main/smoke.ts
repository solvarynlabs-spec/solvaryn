import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserWindow } from "electron";

/**
 * Development-only smoke test: drives the real window through setup, demo data
 * and every screen, saving a screenshot of each and collecting renderer errors.
 * Enabled with SOLVARYN_SMOKE=<output folder> on an unpackaged build.
 */
const ROUTES = [
  "/",
  "/pos",
  "/pos/sales",
  "/pos/sessions",
  "/invoices",
  "/quotes",
  "/credit-notes",
  "/invoices/new?kind=invoice",
  "/customers",
  "/crm/pipeline",
  "/crm/leads",
  "/crm/activities",
  "/products",
  "/categories",
  "/stock",
  "/stock/moves",
  "/stock/inventories",
  "/warehouses",
  "/suppliers",
  "/hr/employees",
  "/hr/departments",
  "/hr/leaves",
  "/payroll",
  "/finance",
  "/finance/transactions",
  "/finance/accounts",
  "/reports",
  "/notifications",
  "/admin/users",
  "/admin/roles",
  "/admin/audit",
  "/admin/backups",
  "/admin/modules",
  "/admin/license",
  "/settings",
  "/care/agenda",
  "/care/reminders",
  "/care/patients",
  "/care/visits",
  "/care/practitioners",
  "/clinic/prescriptions",
  "/clinic/certificates",
  "/dental/chart",
  "/dental/treatments",
  "/dental/acts",
  "/pharmacy/lots",
  "/pharmacy/expiry",
  "/pharmacy/prescriptions",
  "/vet/animals",
  "/vet/visits",
  "/vet/vaccinations",
  "/vet/reminders",
  "/lab/requests",
  "/lab/tests",
  "/physio/plans",
  "/physio/sessions",
];

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runSmoke(win: BrowserWindow, outDir: string, log: (message: string, error?: unknown) => void): Promise<void> {
  mkdirSync(outDir, { recursive: true });
  const problems: { route: string; kind: string; message: string }[] = [];
  let current = "boot";
  win.webContents.on("console-message", (...args: unknown[]) => {
    const e = args[0] as { level?: string | number; message?: string };
    const level = typeof e?.level === "string" ? e.level : args[1];
    const message = e?.message ?? String(args[2] ?? "");
    if (level === "error" || level === 3 || level === "warning" || level === 2) problems.push({ route: current, kind: String(level), message });
  });

  const js = <T>(code: string) => win.webContents.executeJavaScript(code, true) as Promise<T>;
  const shot = async (name: string) => {
    // Force a fresh frame: an occluded window can hand back a stale capture.
    win.webContents.invalidate();
    await wait(200);
    const image = await win.webContents.capturePage().catch(async () => (await wait(800), win.webContents.capturePage()));
    writeFileSync(join(outDir, `${name}.png`), image.toPNG());
  };
  const rpc = (method: string, payload?: unknown) => js<{ ok: boolean; error?: unknown }>(`window.solvaryn.rpc(${JSON.stringify(method)}, ${JSON.stringify(payload ?? {})})`);
  const checkCrash = async (route: string) => {
    const text = await js<string>("document.body.innerText");
    for (const marker of ["Cet écran a rencontré une erreur", "Chargement impossible", "Démarrage impossible"]) {
      if (text.includes(marker)) problems.push({ route, kind: "screen", message: text.slice(0, 400) });
    }
    // textContent: CSS uppercase (kickers) must not hide a raw key.
    const rawText = await js<string>(
      "(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const out = []; while (w.nextNode()) out.push(w.currentNode.nodeValue); return out.join(' '); })()",
    );
    const raw = rawText.match(/\b(?:[a-z]+\.){1,3}[a-zA-Z_]+\b/g)?.filter((k) => /^(common|nav|field|status|res|opt|pos|stock|invoice|crm|hr|payroll|finance|reports|settings|dashboard|license|users|roles|backup|modules|module|notif|demo|table|export|error|validation|care|clinic|dental|pharmacy|vet|lab|physio|doc)\./.test(k));
    // The audit log shows technical action codes on purpose.
    if (raw?.length && route !== "/admin/audit") problems.push({ route, kind: "untranslated", message: [...new Set(raw)].join(", ") });
  };

  await wait(3000);
  await shot("00-setup");
  log("smoke setup", JSON.stringify(await rpc("auth.setup", { companyName: "SARL Smoke Test", adminName: "Admin Test", email: "admin@test.local", password: "Smoke-Test-2026", locale: "fr", currency: "DZD" })));
  await js("location.reload()");
  await wait(2500);
  // Real data, entered through the same calls as the screens (no demo data exists).
  const taxes = (await js<{ ok: boolean; data?: { rows: { id: string; isDefault: boolean }[] } }>(
    `window.solvaryn.rpc("resource.list", { resource: "tax_rates", pageSize: 20 })`,
  )).data?.rows ?? [];
  const taxRateId = (taxes.find((x) => x.isDefault) ?? taxes[0])?.id;
  log("smoke data", JSON.stringify([
    await rpc("resource.save", { resource: "products", values: { name: "Huile de tournesol 1L", sku: "HUI-1L", barcode: "6131000007919", unit: "pcs", price: 28000, taxRateId, trackStock: false } }),
    await rpc("resource.save", { resource: "products", values: { name: "Stylo bille", sku: "STY-01", barcode: "6131000015838", unit: "pcs", price: 9000, taxRateId, trackStock: false } }),
    await rpc("resource.save", { resource: "customers", values: { kind: "company", name: "Client Test SARL" } }),
  ]).slice(0, 300));
  // Health editions: a practitioner, a patient and one record per trade (fails harmlessly when the module is off).
  const health = await js<Record<string, string | null>>(`(async () => {
    const r = window.solvaryn.rpc;
    const id = (x) => (x && x.ok ? x.data.id : null);
    const today = new Date().toISOString().slice(0, 10);
    const out = {};
    out.doc = id(await r("resource.save", { resource: "practitioners", values: { name: "Dr Amel Benali", specialty: "Médecine générale", active: true } }));
    out.patient = id(await r("resource.save", { resource: "patients", values: { lastName: "Haddad", firstName: "Amina", gender: "f", birthDate: "1988-04-12", phone: "0555 12 34 56", insurer: "cnas", insuranceNumber: "88041200123", bloodGroup: "a_pos", allergies: "Pénicilline" } }));
    if (out.patient) {
      await r("resource.save", { resource: "appointments", values: { date: today, time: "09:00", duration: 20, patientId: out.patient, practitionerId: out.doc, reason: "Contrôle tension", status: "arrived" } });
      await r("resource.save", { resource: "appointments", values: { date: today, time: "10:30", duration: 30, patientId: out.patient, practitionerId: out.doc, reason: "Bilan annuel", status: "scheduled" } });
      await r("resource.save", { resource: "visits", values: { date: today, patientId: out.patient, practitionerId: out.doc, reason: "Céphalées", weight: 64, temperature: 37.2, bloodPressure: "12/8", diagnosis: "Céphalée de tension", fee: 200000, paid: 200000, paymentMethod: "cash" } });
      await r("resource.save", { resource: "prescriptions", values: { date: today, patientId: out.patient, practitionerId: out.doc, items: "Paracétamol 1 g — 1 cp x 3/j pendant 5 jours" } });
      await r("resource.save", { resource: "certificates", values: { date: today, patientId: out.patient, practitionerId: out.doc, kind: "rest", startDate: today, restDays: 3 } });
      const act = id(await r("resource.save", { resource: "dental_acts", values: { code: "D01", name: "Composite 1 face", price: 400000, active: true } }));
      if (act) {
        await r("resource.save", { resource: "dental_treatments", values: { date: today, patientId: out.patient, tooth: 36, actId: act, status: "done", paid: 400000 } });
        await r("resource.save", { resource: "dental_treatments", values: { date: today, patientId: out.patient, tooth: 21, actId: act, status: "planned" } });
      }
      const glu = id(await r("resource.save", { resource: "lab_tests", values: { code: "GLY", name: "Glycémie à jeun", section: "biochemistry", sampleType: "blood", unit: "g/L", refLow: 0.7, refHigh: 1.1, price: 30000, active: true } }));
      const hb = id(await r("resource.save", { resource: "lab_tests", values: { code: "HB", name: "Hémoglobine", section: "hematology", sampleType: "blood", unit: "g/dL", refLow: 12, refHigh: 16, price: 40000, active: true } }));
      out.request = id(await r("resource.save", { resource: "lab_requests", values: { date: today, patientId: out.patient, prescriber: "Dr Benali", urgent: true, paid: 0 } }));
      if (out.request && glu && hb) {
        await r("lab.request.addTests", { id: out.request, testIds: [glu, hb] });
        const d = await r("lab.request.detail", { id: out.request });
        if (d.ok) await r("lab.results.save", { id: out.request, results: d.data.results.map((x) => ({ id: x.id, value: x.testId === glu ? "1,28" : "13,5", comment: "" })) });
      }
      out.plan = id(await r("resource.save", { resource: "physio_plans", values: { patientId: out.patient, diagnosis: "Entorse de cheville droite", prescriber: "Dr Benali", startDate: new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10), sessionsPrescribed: 10, sessionFee: 150000, status: "active" } }));
      const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
      if (out.plan) for (const [k, p] of [7, 6, 4, 3].entries()) await r("resource.save", { resource: "physio_sessions", values: { planId: out.plan, practitionerId: out.doc, date: daysAgo(8 - 2 * k), painBefore: p + 1, painAfter: p, techniques: "Massage, renforcement" } });
    }
    out.animal = id(await r("resource.save", { resource: "animals", values: { name: "Rex", species: "dog", breed: "Berger allemand", sex: "m", birthDate: "2021-03-01", ownerName: "Karim Saidi", ownerPhone: "0661 22 33 44" } }));
    if (out.animal) {
      await r("resource.save", { resource: "vet_visits", values: { date: today, animalId: out.animal, reason: "Vaccination annuelle", weight: 32, fee: 250000, paid: 250000, paymentMethod: "cash" } });
      await r("resource.save", { resource: "vaccinations", values: { animalId: out.animal, vaccine: "CHPPiL + Rage", date: today, nextDue: today } });
    }
    const products = await r("resource.list", { resource: "products", pageSize: 5 });
    const product = products.ok ? products.data.rows[0] : null;
    if (product) {
      const soon = new Date(Date.now() + 40 * 86400000).toISOString().slice(0, 10);
      out.lot = id(await r("resource.save", { resource: "medicine_lots", values: { productId: product.id, lotNumber: "A2405", expiryDate: soon, quantity: 24, receivedDate: today } }));
      await r("resource.save", { resource: "pharmacy_prescriptions", values: { date: today, patientName: "Amina Haddad", doctorName: "Dr Benali", insurer: "cnas", amount: 85000, insuredPart: 68000, status: "served", items: "Paracétamol 1 g x2" } });
    }
    return out;
  })()`);
  log("smoke health", JSON.stringify(health));
  await js("location.reload()");
  await wait(2500);

  let i = 1;
  for (const route of process.env.SOLVARYN_SMOKE_QUICK ? [] : ROUTES) {
    current = route;
    await js(`location.hash = ${JSON.stringify(`#${route}`)}`);
    await wait(1400);
    await checkCrash(route);
    await shot(`${String(i++).padStart(2, "0")}-${route.replace(/[^a-z0-9]+/gi, "_") || "home"}`);
  }

  const details: [string, string | null | undefined][] = [
    ["/care/patients/", health.patient],
    ["/lab/requests/", health.request],
    ["/physio/plans/", health.plan],
    ["/vet/animals/", health.animal],
    ["/dental/chart?patient=", health.patient],
  ];
  for (const [base, id] of details) {
    if (!id) continue;
    current = `${base}:id`;
    await js(`location.hash = ${JSON.stringify(`#${base}${id}`)}`);
    await wait(2500);
    log("smoke detail", `${base}${id} -> ${await js<string>("location.hash")} :: ${(await js<string>("document.querySelector('main')?.innerText ?? ''")).slice(0, 160).replace(/\s+/g, " ")}`);
    await checkCrash(current);
    await shot(`7${i++ % 10}-${base.replace(/[^a-z0-9]+/gi, "_")}detail`);
  }

  // Barcode reader: simulate a USB scanner (fast key burst + Enter).
  const scan = (code: string) =>
    js(`(async () => {
      const t = document.activeElement || document.body;
      for (const k of ${JSON.stringify(code)}.split("").concat("Enter")) {
        t.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
        if (k.length === 1 && t instanceof HTMLInputElement) {
          const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
          set.call(t, t.value + k);
          t.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    })()`);
  const code = "6131000007919";
  current = "scan /invoices/new";
  await js(`location.hash = "#/invoices/new"`);
  await wait(1500);
  await js(`document.querySelector('tbody input[maxlength="500"]')?.focus()`);
  await scan(code);
  await wait(300);
  await scan(code);
  await wait(500);
  const inv = await js<{ qty: string[]; desc: string[] }>(
    `({ qty: [...document.querySelectorAll('tbody input[aria-label="Quantité"]')].map((e) => e.value), desc: [...document.querySelectorAll('tbody input[maxlength="500"]')].map((e) => e.value) })`,
  );
  log("smoke scan invoice", JSON.stringify(inv));
  if (!(inv.desc.length === 1 && inv.desc[0] && inv.qty[0] === "2")) problems.push({ route: current, kind: "scan", message: JSON.stringify(inv) });
  await shot("80-scan-invoice");
  await scan("0000000000");
  await wait(400);
  await shot("81-scan-unknown");

  current = "scan /pos";
  await rpc("pos.session.open", { openingFloat: 0 });
  await js(`location.hash = "#/pos"`);
  await wait(1800);
  await js(`document.activeElement?.blur()`);
  await scan(code);
  await wait(600);
  await scan(code);
  await wait(600);
  const posText = await js<string>("document.body.innerText");
  log("smoke scan pos", posText.includes("Stylo") || /\b2\b/.test(posText) ? "ok" : "missing");
  await shot("82-scan-pos");

  current = "/settings printers";
  await js(`location.hash = "#/settings"`);
  await wait(1200);
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === "Imprimantes")?.click()`);
  await wait(1200);
  await checkCrash(current);
  await shot("83-printers");

  // Arabic, right-to-left, dark theme.
  current = "ar-dark";
  log("smoke prefs", JSON.stringify(await rpc("auth.savePreferences", { locale: "ar", theme: "dark" })));
  await js(`location.hash = "#/"; location.reload()`);
  await wait(3000);
  await checkCrash("ar-dark /");
  await shot("90-ar-dark-dashboard");
  await js(`location.hash = "#/invoices"`);
  await wait(1500);
  await shot("91-ar-dark-invoices");
  await js(`location.hash = "#/care/agenda"`);
  await wait(1500);
  await checkCrash("ar-dark /care/agenda");
  await shot("94-ar-dark-agenda");
  await js(`location.hash = "#/pos"`);
  await wait(1500);
  await shot("92-ar-dark-pos");
  await rpc("auth.savePreferences", { locale: "en", theme: "light" });
  await js(`location.hash = "#/reports"; location.reload()`);
  await wait(3000);
  await checkCrash("en /reports");
  await shot("93-en-reports");

  writeFileSync(join(outDir, "problems.json"), JSON.stringify(problems, null, 2));
  log(`smoke done: ${problems.length} problem(s)`);
}
