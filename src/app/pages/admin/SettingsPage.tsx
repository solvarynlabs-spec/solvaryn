import { useEffect, useState, type ReactNode } from "react";
import { Download, FolderOpen, ImagePlus, Printer, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import { CURRENCIES, type AppSettings } from "@shared/settings";
import { useAppStore } from "@/core/app-store";
import { rpc, RpcError } from "@/lib/rpc";
import { act, errorMessage, useHotkeys, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { confirm } from "@/shared/ui/dialog";
import { Checkbox, Field, Input, Select, Switch, Textarea } from "@/shared/ui/input";
import { MoneyInput } from "@/shared/ui/money-input";
import { Tabs } from "@/shared/ui/misc";
import { LOCALES } from "@/shared/ui/locale-switcher";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/toast";
import { ResourcePage } from "@/shared/data/ResourcePage";

type Tab = "company" | "regional" | "taxes" | "documents" | "printers" | "security" | "payroll" | "data" | "about";
type Row = Record<string, any>;

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="sv-panel mb-4 p-5">
      <h2 className="text-[16px]">{title}</h2>
      {description ? <p className="mb-4 text-[13px] text-muted">{description}</p> : <div className="mb-4" />}
      {children}
    </section>
  );
}

export function SettingsPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const isActive = useAppStore((s) => s.isActive);
  const hydrate = useAppStore((s) => s.hydrate);
  const writable = can("settings.write");
  const remote = useRpc<AppSettings>("settings.get");
  const [s, setS] = useState<AppSettings | null>(null);
  const [tab, setTab] = useState<Tab>("company");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (remote.data) setS(remote.data);
  }, [remote.data]);
  const dirty = s && remote.data && JSON.stringify(s) !== JSON.stringify(remote.data);

  async function save() {
    if (!s || !dirty) return;
    setSaving(true);
    try {
      const saved = await rpc<AppSettings>("settings.save", s);
      remote.setData(saved);
      toast.success(t("common.saved"));
      void hydrate();
    } catch (e) {
      toast.error(e instanceof RpcError && e.code === "VALIDATION" ? `${t("error.validation")} (${Object.keys(e.fields).join(", ")})` : errorMessage(e));
    } finally {
      setSaving(false);
    }
  }
  useHotkeys({ "ctrl+s": () => void save() }, [s, dirty]);

  const tabs: { id: Tab; label: string }[] = [
    { id: "company", label: t("settings.company") },
    { id: "regional", label: t("settings.regional") },
    { id: "taxes", label: t("settings.taxes") },
    { id: "documents", label: t("settings.documents") },
    { id: "printers", label: t("printers.title") },
    { id: "security", label: t("settings.security") },
    ...(isActive("payroll") ? [{ id: "payroll" as Tab, label: t("settings.payroll") }] : []),
    { id: "data", label: t("settings.data") },
    { id: "about", label: t("settings.about") },
  ];
  const settingsTab = !["company", "data", "about"].includes(tab);
  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));

  return (
    <div className="sv-fade pb-10">
      <PageHeader
        kicker={t("nav.group.admin")}
        title={t("nav.settings")}
        actions={
          settingsTab && writable ? (
            <>
              <Button disabled={!dirty} onClick={() => remote.data && setS(remote.data)}>
                {t("common.reset")}
              </Button>
              <Button variant="primary" loading={saving} disabled={!dirty} onClick={() => void save()} title="Ctrl+S">
                {t("common.save")}
              </Button>
            </>
          ) : null
        }
      />
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      <fieldset disabled={!writable} className="contents">
        {tab === "company" ? <CompanyTab /> : null}
        {s && tab === "regional" ? (
          <Section title={t("settings.regional")} description={t("settings.regionalHint")}>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label={t("settings.defaultLanguage")}>
                <Select value={s.locale} onChange={(e) => set("locale", e.target.value as AppSettings["locale"])}>
                  {LOCALES.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t("settings.currency")} hint={t("settings.currencyHint")}>
                <Select value={s.currency} onChange={(e) => set("currency", e.target.value)}>
                  {CURRENCIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </Select>
              </Field>
              <Field label={t("settings.dateFormat")}>
                <Select value={s.dateFormat} onChange={(e) => set("dateFormat", e.target.value as AppSettings["dateFormat"])}>
                  <option value="dmy">31/12/2026</option>
                  <option value="iso">2026-12-31</option>
                  <option value="locale">{t("settings.dateLocale")}</option>
                </Select>
              </Field>
            </div>
            <div className="mt-4">
              <p className="mb-1.5 text-[12px] text-muted">{t("settings.weekend")}</p>
              <div className="flex flex-wrap gap-3">
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <Checkbox
                    key={d}
                    label={t(`day.${d}`)}
                    checked={s.weekendDays.includes(d)}
                    onChange={(e) => set("weekendDays", e.target.checked ? [...s.weekendDays, d].sort() : s.weekendDays.filter((x) => x !== d))}
                  />
                ))}
              </div>
            </div>
          </Section>
        ) : null}
        {s && tab === "taxes" ? (
          <>
            <Section title={t("settings.stampDuty")} description={t("settings.stampDutyHint")}>
              <div className="grid items-end gap-4 md:grid-cols-4">
                <Switch checked={s.stampDuty.enabled} onChange={(v) => set("stampDuty", { ...s.stampDuty, enabled: v })} label={t("settings.stampEnabled")} />
                <Field label={t("settings.stampRate")}>
                  <MoneyInput suffix="%" value={s.stampDuty.rateBp} onChange={(v) => set("stampDuty", { ...s.stampDuty, rateBp: v ?? 0 })} />
                </Field>
                <Field label={t("settings.stampMin")}>
                  <MoneyInput value={s.stampDuty.min} onChange={(v) => set("stampDuty", { ...s.stampDuty, min: v ?? 0 })} />
                </Field>
                <Field label={t("settings.stampMax")} hint={t("settings.zeroNoCap")}>
                  <MoneyInput value={s.stampDuty.max} onChange={(v) => set("stampDuty", { ...s.stampDuty, max: v ?? 0 })} />
                </Field>
              </div>
            </Section>
            {isActive("catalog") ? <ResourcePage resource="tax_rates" title={t("settings.taxRates")} /> : null}
          </>
        ) : null}
        {s && tab === "documents" ? (
          <Section title={t("settings.documents")} description={t("settings.documentsHint")}>
            <div className="grid gap-4 md:grid-cols-4">
              {(["invoicePrefix", "quotePrefix", "creditNotePrefix", "posPrefix"] as const).map((k) => (
                <Field key={k} label={t(`settings.${k}`)}>
                  <Input value={s[k]} maxLength={10} onChange={(e) => set(k, e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
                </Field>
              ))}
              <Field label={t("settings.paymentTerms")}>
                <Input type="number" min={0} max={365} value={s.paymentTermsDays} onChange={(e) => set("paymentTermsDays", Number(e.target.value) || 0)} />
              </Field>
              <Field label={t("settings.quoteValidity")}>
                <Input type="number" min={0} max={365} value={s.quoteValidityDays} onChange={(e) => set("quoteValidityDays", Number(e.target.value) || 0)} />
              </Field>
              <div className="flex items-end pb-2 md:col-span-2">
                <Switch checked={s.allowNegativeStock} onChange={(v) => set("allowNegativeStock", v)} label={t("settings.allowNegativeStock")} />
              </div>
              <Field label={t("settings.documentFooter")} className="md:col-span-2">
                <Textarea value={s.documentFooter} maxLength={1000} onChange={(e) => set("documentFooter", e.target.value)} />
              </Field>
              <Field label={t("settings.legalMentions")} className="md:col-span-2">
                <Textarea value={s.legalMentions} maxLength={2000} onChange={(e) => set("legalMentions", e.target.value)} />
              </Field>
            </div>
          </Section>
        ) : null}
        {s && tab === "printers" ? <PrintersTab s={s} set={set} dirty={Boolean(dirty)} /> : null}
        {s && tab === "security" ? (
          <>
            <Section title={t("settings.security")} description={t("settings.securityHint")}>
              <Field label={t("settings.autoLock")} hint={t("settings.autoLockHint")} className="max-w-xs">
                <Input type="number" min={0} max={240} value={s.autoLockMinutes} onChange={(e) => set("autoLockMinutes", Math.max(0, Math.min(240, Number(e.target.value) || 0)))} />
              </Field>
            </Section>
            <Section title={t("settings.backups")}>
              <div className="grid items-end gap-4 md:grid-cols-3">
                <Switch checked={s.backupAuto} onChange={(v) => set("backupAuto", v)} label={t("settings.backupAuto")} />
                <Field label={t("settings.backupInterval")}>
                  <Input type="number" min={1} max={168} value={s.backupIntervalHours} onChange={(e) => set("backupIntervalHours", Math.max(1, Number(e.target.value) || 1))} />
                </Field>
                <Field label={t("settings.backupKeep")}>
                  <Input type="number" min={1} max={365} value={s.backupKeep} onChange={(e) => set("backupKeep", Math.max(1, Number(e.target.value) || 1))} />
                </Field>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2 text-[13px]">
                <span className="text-muted">{t("backup.directory")}</span>
                <code className="rounded bg-raised px-1.5" dir="ltr">
                  {s.backupDir ?? t("settings.defaultFolder")}
                </code>
                <Button
                  size="sm"
                  onClick={async () => {
                    const r = await act(() => rpc<{ directory: string | null }>("backup.chooseDirectory"));
                    if (r?.directory) set("backupDir", r.directory);
                  }}
                >
                  <FolderOpen size={13} /> {t("common.choose")}
                </Button>
                {s.backupDir ? (
                  <Button size="sm" variant="ghost" onClick={() => set("backupDir", null)}>
                    {t("common.reset")}
                  </Button>
                ) : null}
              </div>
            </Section>
          </>
        ) : null}
        {s && tab === "payroll" ? <PayrollRules s={s} set={set} onReset={() => void remote.reload()} /> : null}
        {s && tab === "data" ? <DataTab s={s} set={set} onSave={() => void save()} dirty={Boolean(dirty)} /> : null}
        {tab === "about" ? <AboutTab /> : null}
      </fieldset>
    </div>
  );
}

function CompanyTab() {
  const t = useAppStore((s) => s.t);
  const hydrate = useAppStore((s) => s.hydrate);
  const { data } = useRpc<Row>("company.get");
  const [c, setC] = useState<Row | null>(null);
  const [capital, setCapital] = useState<number | null>(null);
  useEffect(() => {
    if (data) {
      setC(data);
      setCapital(data.capital ?? null);
    }
  }, [data]);
  if (!c) return null;
  const fields: [string, string][] = [
    ["name", "field.name"],
    ["legalForm", "company.legalForm"],
    ["address", "field.address"],
    ["city", "field.city"],
    ["phone", "field.phone"],
    ["email", "field.email"],
    ["website", "company.website"],
    ["rc", "field.rc"],
    ["nif", "field.nif"],
    ["nis", "field.nis"],
    ["ai", "field.ai"],
    ["bankAccount", "company.bankAccount"],
  ];
  return (
    <Section title={t("settings.company")} description={t("settings.companyHint")}>
      <div className="grid gap-4 md:grid-cols-3">
        {fields.map(([k, label]) => (
          <Field key={k} label={t(label)} required={k === "name"}>
            <Input value={c[k] ?? ""} onChange={(e) => setC({ ...c, [k]: e.target.value })} dir={["email", "website", "phone"].includes(k) ? "ltr" : undefined} />
          </Field>
        ))}
        <Field label={t("company.capital")}>
          <MoneyInput value={capital} onChange={setCapital} />
        </Field>
        <div className="flex items-center gap-3 md:col-span-2">
          {c.logo ? <img src={c.logo} alt="" className="h-14 w-14 rounded border border-line object-contain" /> : null}
          <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-[var(--sv-radius)] border border-line bg-surface px-3 text-[13px] hover:bg-raised">
            <ImagePlus size={15} /> {t("company.logo")}
            <input
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 280_000) return toast.error(t("company.logoTooBig"));
                const reader = new FileReader();
                reader.onload = () => setC({ ...c, logo: String(reader.result) });
                reader.readAsDataURL(f);
              }}
            />
          </label>
          {c.logo ? (
            <Button size="sm" variant="ghost" onClick={() => setC({ ...c, logo: null })}>
              <Trash2 size={13} />
            </Button>
          ) : null}
        </div>
      </div>
      <div className="mt-4 flex justify-end">
        <Button
          variant="primary"
          onClick={async () => {
            const payload: Row = { capital };
            for (const [k] of fields) payload[k] = c[k] || null;
            payload.name = c.name;
            payload.logo = c.logo ?? null;
            if (await act(() => rpc("company.save", payload), t("common.saved"))) void hydrate();
          }}
        >
          {t("common.save")}
        </Button>
      </div>
    </Section>
  );
}

function PayrollRules({ s, set, onReset }: { s: AppSettings; set: <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => void; onReset: () => void }) {
  const t = useAppStore((st) => st.t);
  const p = s.payroll;
  const up = (patch: Partial<AppSettings["payroll"]>) => set("payroll", { ...p, ...patch });
  return (
    <Section title={t("settings.payroll")} description={t("settings.payrollHint")}>
      <div className="grid gap-4 md:grid-cols-4">
        <Field label={t("settings.employeeSocial")}>
          <MoneyInput suffix="%" value={p.employeeSocialBp} onChange={(v) => up({ employeeSocialBp: v ?? 0 })} />
        </Field>
        <Field label={t("settings.employerSocial")}>
          <MoneyInput suffix="%" value={p.employerSocialBp} onChange={(v) => up({ employerSocialBp: v ?? 0 })} />
        </Field>
        <Field label={t("settings.workingDays")}>
          <Input type="number" min={1} max={31} value={p.workingDaysPerMonth} onChange={(e) => up({ workingDaysPerMonth: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} />
        </Field>
        <Field label={t("settings.exemption")}>
          <MoneyInput value={p.exemptionThreshold} onChange={(v) => up({ exemptionThreshold: v ?? 0 })} />
        </Field>
        <Field label={t("settings.abatement")}>
          <MoneyInput suffix="%" value={p.abatementBp} onChange={(v) => up({ abatementBp: v ?? 0 })} />
        </Field>
        <Field label={t("settings.abatementMin")}>
          <MoneyInput value={p.abatementMin} onChange={(v) => up({ abatementMin: v ?? 0 })} />
        </Field>
        <Field label={t("settings.abatementMax")}>
          <MoneyInput value={p.abatementMax} onChange={(v) => up({ abatementMax: v ?? 0 })} />
        </Field>
        <Field label={t("settings.smoothingCeiling")}>
          <MoneyInput value={p.smoothingCeiling} onChange={(v) => up({ smoothingCeiling: v ?? 0 })} />
        </Field>
        <div className="md:col-span-4">
          <Switch checked={p.smoothingEnabled} onChange={(v) => up({ smoothingEnabled: v })} label={t("settings.smoothing")} />
        </div>
      </div>
      <h3 className="mt-5 mb-2 text-[14px] font-semibold">{t("settings.brackets")}</h3>
      <div className="space-y-2">
        {p.brackets.map((b, i) => (
          <div key={i} className="flex items-end gap-2">
            <Field label={t("settings.bracketFrom")} className="w-56">
              <MoneyInput value={b.from} onChange={(v) => up({ brackets: p.brackets.map((x, j) => (j === i ? { ...x, from: v ?? 0 } : x)) })} />
            </Field>
            <Field label={t("settings.bracketRate")} className="w-40">
              <MoneyInput suffix="%" value={b.rateBp} onChange={(v) => up({ brackets: p.brackets.map((x, j) => (j === i ? { ...x, rateBp: v ?? 0 } : x)) })} />
            </Field>
            <Button variant="ghost" disabled={p.brackets.length === 1} onClick={() => up({ brackets: p.brackets.filter((_, j) => j !== i) })} aria-label={t("common.delete")}>
              <Trash2 size={14} />
            </Button>
          </div>
        ))}
        <Button size="sm" onClick={() => up({ brackets: [...p.brackets, { from: (p.brackets.at(-1)?.from ?? 0) + 1000000, rateBp: 3500 }] })}>
          + {t("common.add")}
        </Button>
      </div>
      <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-[12px] text-warn">{t("settings.payrollWarning")}</p>
        <Button
          onClick={async () => {
            if (await confirm({ title: t("settings.resetPayroll"), body: t("settings.resetPayrollBody") })) if (await act(() => rpc("settings.resetPayroll"), t("common.saved"))) onReset();
          }}
        >
          <RotateCcw size={14} /> {t("settings.resetPayroll")}
        </Button>
      </div>
    </Section>
  );
}

function PrintersTab({ s, set, dirty }: { s: AppSettings; set: <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => void; dirty: boolean }) {
  const t = useAppStore((st) => st.t);
  const isActive = useAppStore((st) => st.isActive);
  const printers = useRpc<{ name: string; displayName: string; isDefault: boolean }[]>("printers.list");
  const [testing, setTesting] = useState<"" | "receipt" | "document">("");
  const list = printers.data ?? [];
  const missing = (name: string) => Boolean(name) && printers.data !== undefined && !list.some((p) => p.name === name);
  async function test(target: "receipt" | "document") {
    setTesting(target);
    await act(() => rpc("printers.test", { target }), t("printers.testSent"));
    setTesting("");
  }
  const picker = (value: string, onChange: (v: string) => void) => (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t("printers.askEachTime")}</option>
      {list.map((p) => (
        <option key={p.name} value={p.name}>
          {p.displayName}
          {p.isDefault ? ` (${t("printers.default")})` : ""}
        </option>
      ))}
      {missing(value) ? <option value={value}>{value} — {t("printers.notFound")}</option> : null}
    </Select>
  );
  return (
    <>
      {isActive("pos") ? (
        <Section title={t("printers.receiptTitle")} description={t("printers.receiptHint")}>
          <div className="grid items-end gap-4 md:grid-cols-3">
            <Field label={t("printers.receiptPrinter")} className="md:col-span-2" error={missing(s.receiptPrinter) ? t("printers.notFound") : undefined}>
              {picker(s.receiptPrinter, (v) => set("receiptPrinter", v))}
            </Field>
            <Field label={t("printers.paperWidth")}>
              <Select value={String(s.receiptWidthMm)} onChange={(e) => set("receiptWidthMm", Number(e.target.value) === 58 ? 58 : 80)}>
                <option value="80">80 mm</option>
                <option value="58">58 mm</option>
              </Select>
            </Field>
            <div className="md:col-span-2">
              <Switch checked={s.receiptAutoPrint} onChange={(v) => set("receiptAutoPrint", v)} label={t("printers.autoPrint")} />
            </div>
            <Button disabled={dirty} loading={testing === "receipt"} onClick={() => void test("receipt")} title={dirty ? t("printers.saveFirst") : undefined}>
              <Printer size={15} /> {t("printers.test")}
            </Button>
          </div>
        </Section>
      ) : null}
      <Section title={t("printers.documentTitle")} description={t("printers.documentHint")}>
        <div className="grid items-end gap-4 md:grid-cols-3">
          <Field label={t("printers.documentPrinter")} className="md:col-span-2" error={missing(s.documentPrinter) ? t("printers.notFound") : undefined}>
            {picker(s.documentPrinter, (v) => set("documentPrinter", v))}
          </Field>
          <Button disabled={dirty} loading={testing === "document"} onClick={() => void test("document")} title={dirty ? t("printers.saveFirst") : undefined}>
            <Printer size={15} /> {t("printers.test")}
          </Button>
        </div>
      </Section>
      <div className="flex items-center gap-3 text-[13px] text-muted">
        <Button size="sm" variant="ghost" onClick={() => void printers.reload()}>
          <RefreshCw size={14} /> {t("printers.refresh")}
        </Button>
        {printers.data && !list.length ? <span>{t("printers.none")}</span> : <span>{t("printers.count", { n: list.length })}</span>}
        {dirty ? <span className="text-warn">{t("printers.saveFirst")}</span> : null}
      </div>
    </>
  );
}

function DataTab({ s, set, onSave, dirty }: { s: AppSettings; set: <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => void; onSave: () => void; dirty: boolean }) {
  const t = useAppStore((st) => st.t);
  const hydrate = useAppStore((st) => st.hydrate);
  const demo = useRpc<{ present: boolean }>("demo.status");
  const sync = useRpc<Row>("sync.status");
  const [busy, setBusy] = useState(false);
  return (
    <>
      {/* Only for installs that still hold demo data from an older version. */}
      {demo.data?.present ? (
        <Section title={t("demo.title")} description={t("demo.description")}>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              if (!(await confirm({ title: t("demo.remove"), body: t("demo.removeBody"), danger: true }))) return;
              setBusy(true);
              if (await act(() => rpc("demo.remove"), t("demo.removed"))) (void demo.reload(), void hydrate());
              setBusy(false);
            }}
          >
            <Trash2 size={15} /> {t("demo.remove")}
          </Button>
        </Section>
      ) : null}
      <Section title={t("sync.title")} description={t("sync.description")}>
        <div className="grid items-end gap-4 md:grid-cols-3">
          <Field label={t("sync.url")} className="md:col-span-2" hint={t("sync.urlHint")}>
            <Input dir="ltr" value={s.syncUrl} placeholder="https://" onChange={(e) => set("syncUrl", e.target.value.trim())} />
          </Field>
          <Switch checked={s.syncEnabled} disabled={!s.syncUrl} onChange={(v) => set("syncEnabled", v)} label={t("sync.enabled")} />
          <Field label={t("settings.marketplaceUrl")} className="md:col-span-2">
            <Input dir="ltr" value={s.marketplaceUrl} placeholder="https://" onChange={(e) => set("marketplaceUrl", e.target.value.trim())} />
          </Field>
        </div>
        {sync.data ? (
          <p className="mt-3 text-[13px] text-muted">
            {t("sync.pending", { n: sync.data.pending })} · {sync.data.online ? t("app.online") : t("app.offline")}
          </p>
        ) : null}
        <div className="mt-3 flex justify-end">
          <Button variant="primary" disabled={!dirty} onClick={onSave}>
            {t("common.save")}
          </Button>
        </div>
      </Section>
      <Section title={t("settings.dataFolder")}>
        <Button onClick={() => void act(() => rpc("system.openDataFolder"))}>
          <FolderOpen size={15} /> {t("settings.openDataFolder")}
        </Button>
      </Section>
    </>
  );
}

function AboutTab() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const { data } = useRpc<Row>("system.info");
  const settings = useRpc<AppSettings>("settings.get");
  const [update, setUpdate] = useState<Row | null>(null);
  const [checking, setChecking] = useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(settings.data?.updateUrl ?? ""), [settings.data]);
  return (
    <>
      <Section title={t("settings.about")}>
        {data ? (
          <dl className="grid max-w-2xl grid-cols-[180px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted">{t("about.product")}</dt>
            <dd>{data.product.productName}</dd>
            <dt className="text-muted">{t("about.version")}</dt>
            <dd>{data.version}</dd>
            <dt className="text-muted">Electron / Node</dt>
            <dd dir="ltr">
              {data.electron ?? "—"} / {data.node}
            </dd>
            <dt className="text-muted">{t("about.database")}</dt>
            <dd className="font-mono text-[12px] break-all" dir="ltr">
              {data.dataFile}
            </dd>
            <dt className="text-muted">{t("license.machineId")}</dt>
            <dd className="font-mono text-[12px]" dir="ltr">
              {data.machineId}
            </dd>
          </dl>
        ) : null}
      </Section>
      <Section title={t("updates.title")} description={t("updates.description")}>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("updates.url")} className="w-[420px] max-w-full">
            <Input dir="ltr" value={url} placeholder="https://updates.example.com/erp" onChange={(e) => setUrl(e.target.value.trim())} disabled={!can("settings.write")} />
          </Field>
          {can("settings.write") && url !== (settings.data?.updateUrl ?? "") ? (
            <Button onClick={async () => (await act(() => rpc("settings.save", { updateUrl: url }), t("common.saved"))) && void settings.reload()}>{t("common.save")}</Button>
          ) : null}
          <Button
            loading={checking}
            onClick={async () => {
              setChecking(true);
              setUpdate((await act(() => rpc<Row>("updates.check"))) ?? null);
              setChecking(false);
            }}
          >
            <RefreshCw size={15} /> {t("updates.check")}
          </Button>
          {update?.status === "available" && can("settings.write") ? (
            <Button variant="primary" onClick={() => void act(() => rpc("updates.install"))}>
              <Download size={15} /> {t("updates.install")}
            </Button>
          ) : null}
        </div>
        {update ? <p className="mt-3 text-[13px] text-muted">{t(`updates.status.${update.status}`, { version: update.version ?? "", message: update.message ?? "" })}</p> : null}
      </Section>
    </>
  );
}
