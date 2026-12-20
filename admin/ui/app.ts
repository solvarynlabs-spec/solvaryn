/* Solvaryn Licences — renderer. Plain TypeScript + DOM, no framework. */
type Any = any;
declare global {
  interface Window {
    licAdmin: { call(method: string, payload?: unknown): Promise<{ ok: true; data: Any } | { ok: false; error: string }>; onLocked(fn: () => void): () => void };
  }
}

async function call<T = Any>(method: string, payload?: unknown): Promise<T> {
  const r = await window.licAdmin.call(method, payload);
  if (!r.ok) throw new Error(r.error);
  return r.data as T;
}

/* ------------------------------- helpers -------------------------------- */

type Child = Node | string | number | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, Any> = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    // Set through CSSOM: the page's CSP forbids style attributes, not the style API.
    else if (k === "style") el.style.cssText = v;
    else if (k === "value") (el as HTMLInputElement).value = v;
    else if (k === "checked") (el as HTMLInputElement).checked = Boolean(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

const ICONS: Record<string, string> = {
  dash: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  save: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
};
const icon = (name: string) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "1.75");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("stroke-linejoin", "round");
  s.innerHTML = ICONS[name] ?? "";
  return s;
};

function toast(message: string, error = false) {
  const el = h("div", { class: `toast${error ? " err" : ""}` }, message);
  document.getElementById("toasts")!.append(el);
  setTimeout(() => el.remove(), error ? 7000 : 3500);
}

async function guard<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (success) toast(success);
    return r;
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e), true);
    return undefined;
  }
}

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("fr-DZ", { day: "2-digit", month: "2-digit", year: "numeric" }) : "—");
const fmtMoney = (minor: number) => new Intl.NumberFormat("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100) + " DA";
const KIND: Record<string, string> = { trial: "Essai", subscription: "Abonnement", lifetime: "À vie" };
const STATUS: Record<string, string> = { active: "Active", expired: "Expirée", revoked: "Révoquée" };
const field = (label: string, input: HTMLElement, hint?: string, cls = "") => h("label", { class: `field ${cls}` }, label, input, hint ? h("span", { class: "hint" }, hint) : null);
const productIcon = (id: string) => h("img", { src: `./branding/${id}.svg`, alt: "" });

const root = document.getElementById("root")!;
let products: { id: string; name: string; modules: string[] }[] = [];
let modules: { id: string; name: string; dependsOn: string[]; required: boolean }[] = [];
let adminName = "";

/* -------------------------------- boot ---------------------------------- */

async function boot() {
  const status = await call("app.status");
  if (status.setup) return renderSetup();
  if (!status.signedIn) return renderLogin(status.name);
  adminName = status.name;
  return renderShell("dashboard");
}

window.licAdmin.onLocked(() => {
  toast("Session verrouillée après 15 minutes d'inactivité.", true);
  void boot();
});

/* -------------------------------- setup --------------------------------- */

function renderSetup() {
  const name = h("input", { class: "input", maxlength: 80, autofocus: true });
  const pw = h("input", { class: "input", type: "password" });
  const pw2 = h("input", { class: "input", type: "password" });
  let mode: "import" | "generate" = "import";
  let pemPath: string | null = null;
  const pemLabel = h("span", { class: "sub mono" }, "Aucun fichier choisi");
  const importBox = h(
    "div",
    { class: "row" },
    h("button", {
      class: "btn sm",
      type: "button",
      onclick: async () => {
        pemPath = await call("app.choosePem");
        pemLabel.textContent = pemPath ?? "Aucun fichier choisi";
      },
    }, icon("key"), "Choisir private-key.pem"),
    pemLabel,
  );
  const radios = h(
    "div",
    { class: "stack" },
    h("label", { class: "radio" }, h("input", { type: "radio", name: "mode", checked: true, onchange: () => ((mode = "import"), (importBox.style.display = "")) }), h("div", {}, h("b", {}, "Importer la clé existante (recommandé)"), h("span", {}, "La clé qui correspond aux 8 applications déjà construites (tools/license/private-key.pem)."))),
    h("label", { class: "radio" }, h("input", { type: "radio", name: "mode", onchange: () => ((mode = "generate"), (importBox.style.display = "none")) }), h("div", {}, h("b", {}, "Générer une nouvelle clé"), h("span", {}, "Les 8 applications devront être reconstruites avec la nouvelle clé publique, sinon elles refuseront les licences."))),
    importBox,
  );
  const err = h("div");
  const submit = h("button", { class: "btn primary", type: "submit" }, "Créer l'administrateur");
  const form = h(
    "form",
    {
      class: "panel pad stack card",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        err.replaceChildren();
        if (pw.value !== pw2.value) return err.append(h("div", { class: "notice err" }, "Les deux mots de passe ne sont pas identiques."));
        submit.setAttribute("disabled", "");
        const r = await guard(() => call("app.setup", { name: name.value, password: pw.value, keyMode: mode, pemPath }));
        submit.removeAttribute("disabled");
        if (r) {
          if (!r.matchesApps) toast("Nouvelle clé créée : reconstruisez les 8 applications avec la clé publique (Paramètres › Exporter la clé publique).", true);
          void boot();
        }
      },
    },
    h("div", { class: "logo" }, h("img", { src: "./branding/licences.svg", alt: "" }), h("div", {}, h("h1", {}, "Solvaryn Licences"), h("p", { class: "sub" }, "Création du compte administrateur unique"))),
    h("p", { class: "sub" }, "Un seul administrateur délivre les licences des 8 applications Solvaryn. La clé de signature est chiffrée avec votre mot de passe : sans lui, impossible de créer des licences."),
    field("Votre nom", name),
    field("Mot de passe", pw, "10 caractères minimum, lettres et chiffres."),
    field("Confirmer le mot de passe", pw2),
    h("div", {}, h("div", { class: "kicker" }, "Clé de signature"), radios),
    err,
    submit,
  );
  root.replaceChildren(h("div", { class: "auth" }, form));
  name.focus();
}

function renderLogin(name: string) {
  const pw = h("input", { class: "input", type: "password", autofocus: true });
  const submit = h("button", { class: "btn primary", type: "submit" }, "Se connecter");
  const form = h(
    "form",
    {
      class: "panel pad stack card",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        submit.setAttribute("disabled", "");
        const r = await guard(() => call("app.login", { password: pw.value }));
        submit.removeAttribute("disabled");
        if (r) {
          if (!r.matchesApps) toast("Attention : la clé de signature ne correspond pas à celle des applications.", true);
          void boot();
        } else pw.select();
      },
    },
    h("div", { class: "logo" }, h("img", { src: "./branding/licences.svg", alt: "" }), h("div", {}, h("h1", {}, "Solvaryn Licences"), h("p", { class: "sub" }, `Administrateur : ${name}`))),
    field("Mot de passe", pw),
    submit,
  );
  root.replaceChildren(h("div", { class: "auth" }, form));
  pw.focus();
}

/* -------------------------------- shell --------------------------------- */

type Page = "dashboard" | "new" | "list" | "journal" | "settings";
const NAV: [Page, string, string][] = [
  ["dashboard", "Tableau de bord", "dash"],
  ["new", "Nouvelle licence", "plus"],
  ["list", "Licences émises", "list"],
  ["journal", "Journal", "history"],
  ["settings", "Paramètres", "gear"],
];
let main: HTMLElement;
let navEls: Record<string, HTMLElement> = {};

async function renderShell(page: Page) {
  if (!products.length) [products, modules] = await Promise.all([call("catalog.products"), call("catalog.modules")]);
  navEls = {};
  main = h("main", { class: "main" });
  const nav = h(
    "nav",
    { class: "nav" },
    NAV.map(([id, label, ic]) => (navEls[id] = h("button", { onclick: () => go(id) }, icon(ic), label))),
  );
  root.replaceChildren(
    h(
      "div",
      { class: "shell" },
      h(
        "aside",
        { class: "side" },
        h("div", { class: "brand" }, h("img", { src: "./branding/licences.svg", alt: "" }), h("div", {}, h("b", {}, "Solvaryn Licences"), h("span", {}, "Administration"))),
        nav,
        h("div", { class: "side-foot" }, h("span", {}, adminName), h("button", { class: "btn ghost sm", title: "Se déconnecter", onclick: async () => (await call("app.logout"), boot()) }, icon("out"))),
      ),
      main,
    ),
  );
  go(page);
}

function go(page: Page, arg?: Any) {
  for (const [id, el] of Object.entries(navEls)) el.classList.toggle("active", id === page);
  main.scrollTop = 0;
  const pages: Record<Page, (a?: Any) => Promise<void> | void> = { dashboard: pageDashboard, new: pageNew, list: pageList, journal: pageJournal, settings: pageSettings };
  void Promise.resolve(pages[page](arg)).catch((e) => toast(e instanceof Error ? e.message : String(e), true));
}

const head = (kicker: string, title: string, sub?: string, actions?: Node) =>
  h("div", { class: "page-head" }, h("div", {}, h("div", { class: "kicker" }, kicker), h("h1", {}, title), sub ? h("p", { class: "sub" }, sub) : null), actions ?? null);

/* ------------------------------ dashboard ------------------------------- */

async function pageDashboard() {
  const [s, recent] = await Promise.all([call("license.stats"), call("license.list", {})]);
  const stat = (l: string, v: string | number, color?: string) => h("div", { class: "stat" }, h("div", { class: "l" }, l), h("div", { class: "v", style: color ? `color:${color}` : null }, v));
  main.replaceChildren(
    head("Administration", `Bonjour ${adminName.split(" ")[0]}`, "Toutes les licences des 8 applications Solvaryn.", h("button", { class: "btn primary", onclick: () => go("new") }, icon("plus"), "Nouvelle licence")),
    h(
      "div",
      { class: "stack" },
      h("div", { class: "panel stats" }, stat("Licences actives", s.active), stat("Clients", s.customers), stat("Expirent sous 30 jours", s.expiringSoon, s.expiringSoon ? "var(--warn)" : undefined), stat("Expirées", s.expired), stat("Révoquées", s.revoked), stat("Montant encaissé", fmtMoney(s.revenue))),
      h(
        "div",
        { class: "grid g2" },
        h(
          "div",
          { class: "panel" },
          h("div", { style: "padding:14px 16px 4px" }, h("h2", {}, "Licences actives par produit")),
          h("table", {}, h("tbody", {}, s.byProduct.map((p: Any) => h("tr", { class: "click", onclick: () => go("list", { productId: p.id }) }, h("td", {}, h("div", { class: "row" }, h("img", { src: `./branding/${p.id}.svg`, alt: "", style: "width:22px;height:22px" }), p.name)), h("td", { class: "num" }, p.count))))),
        ),
        h(
          "div",
          { class: "panel" },
          h("div", { style: "padding:14px 16px 4px" }, h("h2", {}, "Dernières licences")),
          recent.length
            ? h("table", {}, h("tbody", {}, recent.slice(0, 8).map((r: Any) => h("tr", { class: "click", onclick: () => openDetail(r.id) }, h("td", {}, h("b", {}, r.customer), h("div", { class: "sub" }, `${r.productName} · ${r.licenseId}`)), h("td", { class: "num" }, badge(r.status))))))
            : h("div", { class: "empty" }, "Aucune licence émise pour l'instant."),
        ),
      ),
    ),
  );
}

const badge = (status: string) => h("span", { class: `badge ${status}` }, STATUS[status] ?? status);

/* ----------------------------- new license ------------------------------ */

function pageNew(prefill?: Any) {
  let productId = prefill?.productId ?? products[0].id;
  let kind: "trial" | "subscription" | "lifetime" = prefill?.kind ?? "subscription";
  let chosen = new Set<string>(products.find((p) => p.id === productId)!.modules);

  const customer = h("input", { class: "input", maxlength: 120, value: prefill?.customer ?? "" });
  const contact = h("input", { class: "input", maxlength: 200, placeholder: "Téléphone, e-mail…", value: prefill?.contact ?? "" });
  const machine = h("input", { class: "input mono", maxlength: 35, placeholder: "XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX", value: prefill?.machineId ?? "" });
  const users = h("input", { class: "input", type: "number", min: 1, max: 500, value: prefill?.maxUsers ?? 3 });
  const days = h("input", { class: "input", type: "number", min: 1, max: 3660, value: 365 });
  const until = h("input", { class: "input", type: "date" });
  const updates = h("input", { class: "input", type: "number", min: 0, max: 3660, value: 365 });
  const price = h("input", { class: "input", type: "number", min: 0, step: "0.01", placeholder: "Optionnel" });
  const notes = h("textarea", { class: "input", maxlength: 2000 });

  const productGrid = h("div", { class: "products" });
  const moduleGrid = h("div", { class: "checks" });
  const kindSeg = h("div", { class: "seg" });
  const durationBox = h("div", { class: "grid g3" });

  function drawProducts() {
    productGrid.replaceChildren(
      ...products.map((p) =>
        h("button", { type: "button", class: `product${p.id === productId ? " on" : ""}`, onclick: () => ((productId = p.id), (chosen = new Set(p.modules)), drawProducts(), drawModules()) }, productIcon(p.id), p.name),
      ),
    );
  }
  function drawModules() {
    moduleGrid.replaceChildren(
      ...modules.map((m) => {
        const box = h("input", {
          type: "checkbox",
          checked: chosen.has(m.id),
          disabled: m.required,
          onchange: (e: Event) => {
            const on = (e.target as HTMLInputElement).checked;
            if (on) {
              chosen.add(m.id);
              m.dependsOn.forEach((d) => chosen.add(d));
            } else {
              chosen.delete(m.id);
              modules.filter((x) => x.dependsOn.includes(m.id)).forEach((x) => chosen.delete(x.id));
            }
            drawModules();
          },
        });
        return h("label", { class: `check${m.required ? " locked" : ""}` }, box, m.name);
      }),
    );
  }
  function drawKind() {
    kindSeg.replaceChildren(
      ...(["trial", "subscription", "lifetime"] as const).map((k) =>
        h("button", { type: "button", class: k === kind ? "on" : "", onclick: () => ((kind = k), (days.value = k === "trial" ? "30" : "365"), drawKind()) }, KIND[k]),
      ),
    );
    durationBox.replaceChildren(
      ...(kind === "lifetime"
        ? [field("Mises à jour incluses (jours)", updates, "Les versions publiées pendant cette période restent utilisables à vie.")]
        : [field("Durée (jours)", days, "Ignorée si une date est choisie."), field("Ou date d'expiration", until)]),
      field("Utilisateurs maximum", users),
    );
  }
  drawProducts();
  drawModules();
  drawKind();

  const result = h("div");
  const submit = h("button", { class: "btn primary", type: "submit" }, icon("key"), "Créer et signer la licence");
  const form = h(
    "form",
    {
      class: "stack",
      onsubmit: async (e: Event) => {
        e.preventDefault();
        submit.setAttribute("disabled", "");
        const r = await guard(
          () =>
            call("license.issue", {
              customer: customer.value,
              contact: contact.value,
              productId,
              kind,
              modules: [...chosen],
              days: Number(days.value),
              expiresAt: until.value || null,
              updatesDays: Number(updates.value),
              machineId: machine.value,
              maxUsers: Number(users.value),
              price: price.value === "" ? null : Number(price.value),
              notes: notes.value,
            }),
          "Licence créée et signée.",
        );
        submit.removeAttribute("disabled");
        if (r) {
          result.replaceChildren(keyPanel(r, true));
          result.scrollIntoView({ behavior: "smooth" });
        }
      },
    },
    h("section", { class: "panel pad stack" }, h("h2", {}, "Client"), h("div", { class: "grid g2" }, field("Nom du client / société *", customer), field("Contact", contact))),
    h("section", { class: "panel pad stack" }, h("h2", {}, "Produit"), productGrid, h("div", { class: "kicker" }, "Modules inclus"), moduleGrid),
    h(
      "section",
      { class: "panel pad stack" },
      h("h2", {}, "Licence"),
      kindSeg,
      durationBox,
      field("ID machine du client", machine, "Le client le copie dans son application : Administration › Licence. Laissez vide pour une licence non liée à un PC (déconseillé)."),
      h("div", { class: "grid g2" }, field("Prix (DA)", price), field("Notes internes", notes)),
    ),
    h("div", { class: "row" }, submit),
    result,
  );
  main.replaceChildren(head("Licences", "Nouvelle licence", "Signée avec votre clé : elle fonctionne hors ligne, chez le client."), form);
  customer.focus();
}

function keyPanel(r: Any, fresh = false) {
  return h(
    "section",
    { class: "panel pad stack" },
    fresh ? h("div", { class: "notice ok" }, `Licence ${r.licenseId} créée pour ${r.customer} — ${r.productName}.`) : null,
    h("h2", {}, "Clé de licence à envoyer au client"),
    h("p", { class: "sub" }, "Le client la colle dans son application : Administration › Licence › Activer. Vous pouvez aussi lui envoyer le fichier .lic."),
    h("div", { class: "keybox" }, r.key),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn primary", type: "button", onclick: () => guard(() => call("license.copyKey", { id: r.id }), "Clé copiée dans le presse-papiers.") }, icon("copy"), "Copier la clé"),
      h("button", { class: "btn", type: "button", onclick: () => guard(async () => { const p = await call("license.saveFile", { id: r.id }); if (p) toast(`Fichier enregistré : ${p}`); }) }, icon("save"), "Enregistrer le fichier .lic"),
      fresh ? h("button", { class: "btn ghost", type: "button", onclick: () => go("new") }, "Nouvelle licence") : null,
    ),
  );
}

/* ------------------------------- list ----------------------------------- */

async function pageList(filters?: { productId?: string }) {
  const search = h("input", { class: "input", placeholder: "Client, n° de licence, ID machine…", style: "width:320px" });
  const prod = h("select", { class: "input", style: "width:200px" }, h("option", { value: "" }, "Tous les produits"), products.map((p) => h("option", { value: p.id }, p.name)));
  const status = h("select", { class: "input", style: "width:160px" }, h("option", { value: "" }, "Tous les statuts"), Object.entries(STATUS).map(([k, v]) => h("option", { value: k }, v)));
  prod.value = filters?.productId ?? "";
  const tableBox = h("div", { class: "panel" });
  let timer: number | undefined;
  async function load() {
    const rows = await call("license.list", { search: search.value, productId: prod.value, status: status.value });
    tableBox.replaceChildren(
      rows.length
        ? h(
            "table",
            {},
            h("thead", {}, h("tr", {}, ["Client", "Produit", "Type", "Licence", "Émise", "Expire", "Statut"].map((c) => h("th", {}, c)))),
            h(
              "tbody",
              {},
              rows.map((r: Any) =>
                h(
                  "tr",
                  { class: "click", onclick: () => openDetail(r.id, load) },
                  h("td", {}, h("b", {}, r.customer), r.contact ? h("div", { class: "sub" }, r.contact) : null),
                  h("td", {}, h("div", { class: "row" }, h("img", { src: `./branding/${r.productId}.svg`, alt: "", style: "width:20px;height:20px" }), r.productName)),
                  h("td", {}, h("span", { class: "badge kind" }, KIND[r.kind])),
                  h("td", { class: "mono" }, r.licenseId),
                  h("td", {}, fmtDate(r.issuedAt)),
                  h("td", {}, r.kind === "lifetime" ? "Jamais" : fmtDate(r.expiresAt)),
                  h("td", {}, badge(r.status)),
                ),
              ),
            ),
          )
        : h("div", { class: "empty" }, "Aucune licence."),
    );
  }
  search.addEventListener("input", () => (clearTimeout(timer), (timer = window.setTimeout(load, 200))));
  prod.addEventListener("change", load);
  status.addEventListener("change", load);
  main.replaceChildren(
    head("Licences", "Licences émises", undefined, h("div", { class: "row" }, h("button", { class: "btn", onclick: () => guard(async () => { const p = await call("license.exportCsv"); if (p) toast(`Export enregistré : ${p}`); }) }, icon("save"), "Exporter (CSV)"), h("button", { class: "btn primary", onclick: () => go("new") }, icon("plus"), "Nouvelle licence"))),
    h("div", { class: "row", style: "margin-bottom:14px" }, search, prod, status),
    tableBox,
  );
  await load();
}

async function openDetail(id: string, onChange?: () => void) {
  const r = await call("license.get", { id });
  const close = () => bg.remove();
  const bg = h("div", { class: "drawer-bg", onclick: (e: Event) => e.target === bg && close() });
  const drawer = h(
    "div",
    { class: "drawer stack" },
    h("div", { class: "row", style: "justify-content:space-between" }, h("div", {}, h("div", { class: "kicker" }, r.licenseId), h("h1", {}, r.customer)), h("button", { class: "btn ghost", onclick: close }, "Fermer")),
    h(
      "dl",
      {},
      h("dt", {}, "Produit"), h("dd", {}, r.productName),
      h("dt", {}, "Type"), h("dd", {}, KIND[r.kind]),
      h("dt", {}, "Statut"), h("dd", {}, badge(r.status), r.revokeReason ? h("div", { class: "sub" }, r.revokeReason) : null),
      h("dt", {}, "Modules"), h("dd", {}, r.modules.map((m: string) => modules.find((x) => x.id === m)?.name ?? m).join(", ")),
      h("dt", {}, "Émise le"), h("dd", {}, fmtDate(r.issuedAt)),
      h("dt", {}, "Expire le"), h("dd", {}, r.kind === "lifetime" ? `Jamais (mises à jour jusqu'au ${fmtDate(r.updatesUntil)})` : fmtDate(r.expiresAt)),
      h("dt", {}, "ID machine"), h("dd", { class: "mono" }, r.machineId ?? "Non liée"),
      h("dt", {}, "Utilisateurs"), h("dd", {}, r.maxUsers),
      h("dt", {}, "Contact"), h("dd", {}, r.contact || "—"),
      h("dt", {}, "Prix"), h("dd", {}, r.price == null ? "—" : fmtMoney(r.price)),
      h("dt", {}, "Notes"), h("dd", {}, r.notes || "—"),
    ),
    keyPanel(r),
    h(
      "div",
      { class: "row" },
      h("button", { class: "btn", onclick: () => (close(), go("new", { customer: r.customer, contact: r.contact, productId: r.productId, kind: r.kind, machineId: r.machineId, maxUsers: r.maxUsers })) }, icon("plus"), "Renouveler / nouvelle licence pour ce client"),
      r.status !== "revoked"
        ? h(
            "button",
            {
              class: "btn danger",
              onclick: async () => {
                const reason = await ask("Révoquer cette licence ?", "Motif (impayé, remboursement, remplacée…)");
                if (!reason) return;
                if (await guard(() => call("license.revoke", { id: r.id, reason: reason.trim() }), "Licence marquée comme révoquée.")) {
                  close();
                  onChange?.();
                }
              },
            },
            icon("ban"),
            "Révoquer",
          )
        : null,
    ),
    r.status !== "revoked" ? h("p", { class: "sub" }, "Une licence est vérifiée hors ligne chez le client : la révocation l'inscrit dans votre registre. Pour la couper chez le client, désactivez-la sur son poste ou attendez son expiration.") : null,
  );
  bg.append(drawer);
  document.body.append(bg);
}

/** Small modal asking for a reason (window.prompt does not exist in Electron). */
function ask(title: string, label: string): Promise<string | null> {
  return new Promise((resolve) => {
    const input = h("input", { class: "input", maxlength: 500 });
    const done = (v: string | null) => (bg.remove(), resolve(v));
    const bg = h(
      "div",
      { class: "drawer-bg", style: "justify-content:center;align-items:center;z-index:30" },
      h(
        "form",
        {
          class: "panel pad stack",
          style: "width:440px",
          onsubmit: (e: Event) => {
            e.preventDefault();
            if (input.value.trim().length >= 3) done(input.value.trim());
            else toast("Indiquez un motif (3 caractères minimum).", true);
          },
        },
        h("h2", {}, title),
        field(label, input),
        h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "btn", type: "button", onclick: () => done(null) }, "Annuler"), h("button", { class: "btn danger", type: "submit" }, "Révoquer")),
      ),
    );
    document.body.append(bg);
    input.focus();
  });
}

/* ------------------------------ journal --------------------------------- */

async function pageJournal() {
  const rows = await call("app.journal");
  const LABEL: Record<string, string> = {
    "admin.setup": "Création de l'administrateur",
    "admin.login": "Connexion",
    "admin.login.failed": "Mot de passe incorrect",
    "admin.password": "Mot de passe modifié",
    "admin.backup": "Sauvegarde",
    "license.issue": "Licence créée",
    "license.revoke": "Licence révoquée",
    "license.file": "Fichier .lic enregistré",
  };
  main.replaceChildren(
    head("Sécurité", "Journal", "Toutes les actions de l'administrateur."),
    h("div", { class: "panel" }, rows.length ? h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Date"), h("th", {}, "Action"), h("th", {}, "Détail"))), h("tbody", {}, rows.map((r: Any) => h("tr", {}, h("td", {}, new Date(r.at).toLocaleString("fr-DZ")), h("td", {}, LABEL[r.action] ?? r.action), h("td", {}, r.detail))))) : h("div", { class: "empty" }, "Journal vide.")),
  );
}

/* ------------------------------ settings -------------------------------- */

async function pageSettings() {
  const [info, status] = await Promise.all([call("app.keyInfo"), call("app.status")]);
  const cur = h("input", { class: "input", type: "password" });
  const next = h("input", { class: "input", type: "password" });
  const next2 = h("input", { class: "input", type: "password" });
  main.replaceChildren(
    head("Administration", "Paramètres"),
    h(
      "div",
      { class: "stack" },
      h(
        "section",
        { class: "panel pad stack" },
        h("h2", {}, "Clé de signature"),
        info.matchesApps
          ? h("div", { class: "notice ok" }, "La clé correspond à celle des 8 applications : les licences créées ici y sont acceptées.")
          : h("div", { class: "notice warn" }, "Cette clé ne correspond pas aux applications actuelles : exportez la clé publique et reconstruisez les 8 applications avec elle."),
        h("dl", {}, h("dt", {}, "Empreinte de votre clé"), h("dd", { class: "mono" }, info.fingerprint), h("dt", {}, "Empreinte des applications"), h("dd", { class: "mono" }, status.appsKeyFingerprint)),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: () => guard(async () => { const p = await call("app.exportPublicKey"); if (p) toast(`Clé publique enregistrée : ${p}`); }) }, icon("save"), "Exporter la clé publique")),
      ),
      h(
        "section",
        { class: "panel pad stack" },
        h("h2", {}, "Mot de passe"),
        h("div", { class: "grid g3" }, field("Mot de passe actuel", cur), field("Nouveau mot de passe", next, "10 caractères minimum, lettres et chiffres."), field("Confirmer", next2)),
        h(
          "div",
          { class: "row" },
          h("button", {
            class: "btn primary",
            onclick: async () => {
              if (next.value !== next2.value) return toast("Les deux mots de passe ne sont pas identiques.", true);
              if (await guard(() => call("app.changePassword", { current: cur.value, next: next.value }), "Mot de passe modifié.")) cur.value = next.value = next2.value = "";
            },
          }, "Changer le mot de passe"),
        ),
      ),
      h(
        "section",
        { class: "panel pad stack" },
        h("h2", {}, "Données"),
        h("p", { class: "sub" }, `Registre des licences : ${status.dataDir}. Sauvegardez-le régulièrement (clé USB, autre disque) : la clé de signature y est stockée chiffrée.`),
        h("div", { class: "row" }, h("button", { class: "btn", onclick: () => guard(async () => { const p = await call("app.backup"); if (p) toast(`Sauvegarde enregistrée : ${p}`); }) }, icon("save"), "Sauvegarder le registre"), h("button", { class: "btn ghost", onclick: () => call("app.openDataDir") }, "Ouvrir le dossier")),
        h("p", { class: "sub" }, `Version ${status.version}`),
      ),
    ),
  );
}

void boot().catch((e) => {
  root.replaceChildren(h("div", { class: "auth" }, h("div", { class: "panel pad notice err" }, `Démarrage impossible : ${e instanceof Error ? e.message : e}`)));
});

export {};
