import { useState } from "react";
import { Lock, LogOut } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { rpc, RpcError } from "@/lib/rpc";
import { errorMessage } from "@/lib/hooks";
import { AuthLayout } from "@/shared/ui/auth-layout";
import { Button } from "@/shared/ui/button";
import { Field, Input, Select } from "@/shared/ui/input";
import { LOCALES } from "@/shared/ui/locale-switcher";
import type { Locale } from "@shared/i18n";

function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-[var(--sv-radius)] border border-danger/40 bg-danger/10 px-3 py-2 text-[13px] text-danger">
      {message}
    </p>
  );
}

export function SetupPage() {
  const t = useAppStore((s) => s.t);
  const locale = useAppStore((s) => s.locale);
  const setLocale = useAppStore((s) => s.setLocale);
  const hydrate = useAppStore((s) => s.hydrate);
  const [form, setForm] = useState({ companyName: "", adminName: "", email: "", password: "", confirm: "", currency: "DZD" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.companyName.trim().length < 2) local.companyName = t("validation.required");
    if (form.adminName.trim().length < 2) local.adminName = t("validation.required");
    if (!/^\S+@\S+\.\S+$/.test(form.email)) local.email = t("validation.email");
    if (form.password.length < 8 || !/[a-zA-Z]/.test(form.password) || !/\d/.test(form.password)) local.password = t("validation.password");
    if (form.password !== form.confirm) local.confirm = t("validation.passwordMismatch");
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setError(null);
    try {
      await rpc("auth.setup", { companyName: form.companyName, adminName: form.adminName, email: form.email, password: form.password, locale, currency: form.currency });
      await hydrate();
    } catch (err) {
      if (err instanceof RpcError && Object.keys(err.fields).length) setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, t(`validation.${v}`)])));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form onSubmit={(e) => void submit(e)} className="sv-panel sv-pop w-full max-w-lg space-y-4 p-7" noValidate>
        <div>
          <p className="sv-kicker">{t("setup.kicker")}</p>
          <h2 className="mt-1 text-[24px]">{t("setup.title")}</h2>
          <p className="mt-1 text-muted">{t("setup.body")}</p>
        </div>
        <FormError message={error} />
        <Field label={t("setup.company")} error={errors.companyName} required>
          <Input value={form.companyName} onChange={set("companyName")} autoFocus />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("settings.language")}>
            <Select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
              {LOCALES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t("settings.currency")}>
            <Select value={form.currency} onChange={set("currency")}>
              {["DZD", "EUR", "USD", "MAD", "TND"].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label={t("setup.adminName")} error={errors.adminName} required>
          <Input value={form.adminName} onChange={set("adminName")} autoComplete="name" />
        </Field>
        <Field label={t("login.email")} error={errors.email} required>
          <Input type="email" dir="ltr" value={form.email} onChange={set("email")} autoComplete="username" />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={t("login.password")} error={errors.password} hint={t("validation.password")} required>
            <Input type="password" value={form.password} onChange={set("password")} autoComplete="new-password" />
          </Field>
          <Field label={t("setup.confirm")} error={errors.confirm} required>
            <Input type="password" value={form.confirm} onChange={set("confirm")} autoComplete="new-password" />
          </Field>
        </div>
        <p className="text-[12px] text-muted">{t("setup.trial")}</p>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {t("setup.submit")}
        </Button>
      </form>
    </AuthLayout>
  );
}

export function LoginPage() {
  const t = useAppStore((s) => s.t);
  const hydrate = useAppStore((s) => s.hydrate);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email || !password) return;
    setBusy(true);
    setError(null);
    try {
      await rpc("auth.login", { email, password });
      await hydrate();
    } catch (err) {
      setError(errorMessage(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <form onSubmit={(e) => void submit(e)} className="sv-panel sv-pop w-full max-w-sm space-y-4 p-7">
        <div>
          <p className="sv-kicker">{t("login.kicker")}</p>
          <h2 className="mt-1 text-[24px]">{t("login.title")}</h2>
        </div>
        <FormError message={error} />
        <Field label={t("login.email")}>
          <Input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoFocus />
        </Field>
        <Field label={t("login.password")}>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy} disabled={!email || !password}>
          {t("login.submit")}
        </Button>
        <p className="text-[12px] text-faint">{t("login.forgot")}</p>
      </form>
    </AuthLayout>
  );
}

export function LockScreen() {
  const t = useAppStore((s) => s.t);
  const user = useAppStore((s) => s.boot?.session?.user);
  const setLocked = useAppStore((s) => s.setLocked);
  const hydrate = useAppStore((s) => s.hydrate);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await rpc("auth.unlock", { password });
      setLocked(false);
    } catch (err) {
      setError(errorMessage(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sv-fade fixed inset-0 z-[80] grid place-items-center bg-sidebar/95 p-6 backdrop-blur-sm">
      <form onSubmit={(e) => void submit(e)} className="sv-panel sv-pop w-full max-w-sm space-y-4 p-7 text-center">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-accent/15 text-accent">
          <Lock size={22} />
        </div>
        <div>
          <h2 className="text-[20px]">{t("lock.title")}</h2>
          <p className="mt-1 text-muted">{t("lock.body", { name: user?.displayName ?? "" })}</p>
        </div>
        <FormError message={error} />
        <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus aria-label={t("login.password")} placeholder={t("login.password")} />
        <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={!password}>
          {t("lock.unlock")}
        </Button>
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-ink"
          onClick={async () => {
            await rpc("auth.logout").catch(() => undefined);
            await hydrate();
          }}
        >
          <LogOut size={13} /> {t("lock.switchUser")}
        </button>
      </form>
    </div>
  );
}

export function ChangePasswordForm({ onDone, forced }: { onDone: () => void; forced?: boolean }) {
  const t = useAppStore((s) => s.t);
  const [form, setForm] = useState({ current: "", next: "", confirm: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (form.next.length < 8 || !/[a-zA-Z]/.test(form.next) || !/\d/.test(form.next)) local.next = t("validation.password");
    if (form.next !== form.confirm) local.confirm = t("validation.passwordMismatch");
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    setError(null);
    try {
      await rpc("auth.changePassword", { current: form.current, next: form.next });
      onDone();
    } catch (err) {
      if (err instanceof RpcError && Object.keys(err.fields).length) setErrors(Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, t(`validation.${v}`)])));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3">
      {forced ? <p className="text-muted">{t("password.forced")}</p> : null}
      <FormError message={error} />
      <Field label={t("password.current")} error={errors.current}>
        <Input type="password" value={form.current} onChange={(e) => setForm({ ...form, current: e.target.value })} autoComplete="current-password" />
      </Field>
      <Field label={t("password.new")} error={errors.next} hint={t("validation.password")}>
        <Input type="password" value={form.next} onChange={(e) => setForm({ ...form, next: e.target.value })} autoComplete="new-password" />
      </Field>
      <Field label={t("setup.confirm")} error={errors.confirm}>
        <Input type="password" value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} autoComplete="new-password" />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          {t("password.submit")}
        </Button>
      </div>
    </form>
  );
}
