import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCheck, Copy, DatabaseBackup, FolderOpen, KeyRound, Plus, RotateCcw, ShieldCheck, Trash2, Upload } from "lucide-react";
import { MODULE_IDS, MODULES } from "@shared/modules";
import type { LicenseState } from "@shared/license";
import { useAppStore } from "@/core/app-store";
import { rpc, RpcError } from "@/lib/rpc";
import { act, errorMessage, useDebounced, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { confirm, Dialog } from "@/shared/ui/dialog";
import { ErrorState } from "@/shared/ui/empty-state";
import { Checkbox, Field, Input, Select, Switch, Textarea } from "@/shared/ui/input";
import { Badge, Stat, StatRow } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { toast } from "@/shared/ui/toast";
import { DataTable, Pagination, type Column } from "@/shared/data/DataTable";
import { ExportMenu } from "@/shared/data/ExportMenu";
import { exportRows } from "@/shared/data/export";
import { DateRange, SearchBox, Toolbar } from "@/shared/data/Toolbar";
import { notificationText, useNotifications } from "../../shell/Notifications";

type Row = Record<string, any>;

/* -------------------------------- Users -------------------------------- */

export function UsersPage() {
  const t = useAppStore((s) => s.t);
  const me = useAppStore((s) => s.boot?.session?.user.id);
  const { data, error, reload } = useRpc<Row[]>("users.list");
  const roles = useRpc<Row[]>("roles.list");
  const [editing, setEditing] = useState<Row | null>(null);
  const columns: Column<Row>[] = [
    { key: "displayName", label: t("field.name") },
    { key: "email", label: t("login.email") },
    { key: "roleName", label: t("users.role"), render: (r) => (roles.data?.find((x) => x.id === r.roleId)?.builtIn ? t(`role.${r.roleCode}`) : r.roleName) },
    { key: "active", label: t("field.active"), type: "boolean" },
    { key: "lastLoginAt", label: t("users.lastLogin"), type: "datetime" },
    {
      key: "lockedUntil",
      label: t("users.locked"),
      render: (r) => (r.lockedUntil && r.lockedUntil > new Date().toISOString() ? <Badge tone="danger">{t("users.lockedUntil", { time: String(r.lockedUntil).slice(11, 16) })}</Badge> : null),
    },
  ];
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.admin")}
        title={t("nav.users")}
        description={t("users.description")}
        actions={
          <>
            <ExportMenu disabled={!data?.length} onExport={(f) => exportRows(t("nav.users"), columns, data ?? [], f)} />
            <Button variant="primary" onClick={() => setEditing({})}>
              <Plus size={15} /> {t("users.new")}
            </Button>
          </>
        }
      />
      {error ? (
        <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} />
      ) : (
        <DataTable
          rows={data ?? []}
          columns={columns}
          onRowClick={setEditing}
          actions={(r) =>
            r.id !== me ? (
              <Button
                size="sm"
                variant="ghost"
                aria-label={t("common.delete")}
                onClick={async () => {
                  if (await confirm({ title: t("common.deleteTitle"), body: t("users.deleteBody", { name: r.displayName }), danger: true }))
                    if (await act(() => rpc("users.delete", { id: r.id }), t("common.deleted"))) void reload();
                }}
              >
                <Trash2 size={14} />
              </Button>
            ) : null
          }
        />
      )}
      <UserDialog user={editing} roles={roles.data ?? []} onClose={() => setEditing(null)} onSaved={() => void reload()} />
      <p className="mt-3 text-[12px] text-faint">{t("users.licenseNote")}</p>
    </div>
  );
}

function UserDialog({ user, roles, onClose, onSaved }: { user: Row | null; roles: Row[]; onClose: () => void; onSaved: () => void }) {
  const t = useAppStore((s) => s.t);
  const [form, setForm] = useState({ email: "", displayName: "", roleId: "", active: true, password: "", mustChangePassword: true });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!user) return;
    setErrors({});
    setForm({
      email: user.email ?? "",
      displayName: user.displayName ?? "",
      roleId: user.roleId ?? roles.find((r) => r.code === "cashier")?.id ?? roles[0]?.id ?? "",
      active: user.active ?? true,
      password: "",
      mustChangePassword: !user.id,
    });
  }, [user, roles]);
  async function save() {
    setBusy(true);
    try {
      await rpc("users.save", { id: user?.id, ...form, email: form.email.trim().toLowerCase() });
      toast.success(t("common.saved"));
      onSaved();
      onClose();
    } catch (e) {
      if (e instanceof RpcError) setErrors(Object.fromEntries(Object.entries(e.fields).map(([k, v]) => [k, t(`validation.${v}`)])));
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open={Boolean(user)}
      onClose={onClose}
      size="sm"
      title={user?.id ? t("users.edit") : t("users.new")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t("field.name")} required error={errors.displayName}>
          <Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
        </Field>
        <Field label={t("login.email")} required error={errors.email}>
          <Input type="email" dir="ltr" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label={t("users.role")} required>
          <Select value={form.roleId} onChange={(e) => setForm({ ...form, roleId: e.target.value })}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.builtIn ? t(`role.${r.code}`) : r.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={user?.id ? t("users.resetPassword") : t("login.password")} required={!user?.id} error={errors.password} hint={t("validation.password")}>
          <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        </Field>
        <div className="flex flex-col gap-2">
          <Switch checked={form.active} onChange={(v) => setForm({ ...form, active: v })} label={t("field.active")} />
          <Switch checked={form.mustChangePassword} onChange={(v) => setForm({ ...form, mustChangePassword: v })} label={t("users.mustChange")} />
        </div>
      </div>
    </Dialog>
  );
}

/* -------------------------------- Roles -------------------------------- */

export function RolesPage() {
  const t = useAppStore((s) => s.t);
  const { data, reload } = useRpc<Row[]>("roles.list");
  const [editing, setEditing] = useState<Row | null>(null);
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.admin")}
        title={t("nav.roles")}
        description={t("roles.description")}
        actions={
          <Button variant="primary" onClick={() => setEditing({ permissions: [] })}>
            <Plus size={15} /> {t("roles.new")}
          </Button>
        }
      />
      <DataTable
        rows={data ?? []}
        onRowClick={setEditing}
        columns={[
          { key: "name", label: t("field.name"), render: (r) => (r.builtIn ? t(`role.${r.code}`) : r.name) },
          { key: "builtIn", label: t("roles.builtIn"), type: "boolean" },
          { key: "permissions", label: t("roles.permissions"), render: (r) => (r.permissions.includes("*") ? t("roles.all") : String(r.permissions.length)) },
        ]}
        actions={(r) =>
          !r.builtIn ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={t("common.delete")}
              onClick={async () => {
                if (await confirm({ title: t("common.deleteTitle"), body: t("common.deleteBody"), danger: true })) if (await act(() => rpc("roles.delete", { id: r.id }), t("common.deleted"))) void reload();
              }}
            >
              <Trash2 size={14} />
            </Button>
          ) : null
        }
      />
      <RoleDialog role={editing} onClose={() => setEditing(null)} onSaved={() => void reload()} />
    </div>
  );
}

function RoleDialog({ role, onClose, onSaved }: { role: Row | null; onClose: () => void; onSaved: () => void }) {
  const t = useAppStore((s) => s.t);
  const [name, setName] = useState("");
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const locked = Boolean(role?.builtIn && role.code === "admin");
  useEffect(() => {
    if (!role) return;
    setName(role.builtIn ? t(`role.${role.code}`) : (role.name ?? ""));
    setPerms(new Set(role.permissions ?? []));
  }, [role, t]);
  const toggle = (p: string) => setPerms((s) => {
    const n = new Set(s);
    if (n.has(p)) n.delete(p);
    else n.add(p);
    return n;
  });
  return (
    <Dialog
      open={Boolean(role)}
      onClose={onClose}
      size="lg"
      title={role?.id ? t("roles.edit") : t("roles.new")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          {!locked ? (
            <Button
              variant="primary"
              onClick={async () => {
                if (await act(() => rpc("roles.save", { id: role?.id, name: role?.builtIn ? role.name : name, permissions: [...perms] }), t("common.saved"))) {
                  onSaved();
                  onClose();
                }
              }}
            >
              {t("common.save")}
            </Button>
          ) : null}
        </>
      }
    >
      {locked ? <p className="mb-3 text-muted">{t("roles.adminLocked")}</p> : null}
      {!role?.builtIn ? (
        <Field label={t("field.name")} required className="mb-4 max-w-sm">
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {MODULE_IDS.map((m) => (
          <fieldset key={m} className="rounded-[var(--sv-radius)] border border-line p-3">
            <legend className="px-1 text-[12px] font-semibold">{t(`module.${m}.name`)}</legend>
            <div className="space-y-1.5">
              {MODULES[m].permissions.map((p) => (
                <Checkbox key={p} label={t(`perm.${p}`)} checked={locked || perms.has(p)} disabled={locked} onChange={() => toggle(p)} />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}

/* -------------------------------- Audit -------------------------------- */

export function AuditPage() {
  const t = useAppStore((s) => s.t);
  const [search, setSearch] = useState("");
  const debounced = useDebounced(search);
  const [range, setRange] = useState({ from: "", to: "" });
  const [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Row | null>(null);
  useEffect(() => setPage(1), [debounced, range]);
  const params = { search: debounced, ...range, page, pageSize: 50 };
  const { data } = useRpc<{ rows: Row[]; total: number }>("audit.list", params);
  const columns: Column<Row>[] = [
    { key: "at", label: t("field.date"), type: "datetime", render: (r) => `${useAppStore.getState().date(r.at)} ${String(r.at).slice(11, 19)}` },
    { key: "userName", label: t("audit.user") },
    { key: "action", label: t("audit.action") },
    { key: "entity", label: t("audit.entity") },
    { key: "entityId", label: "ID", render: (r) => <span className="font-mono text-[11px] text-faint">{r.entityId?.slice(0, 8) ?? ""}</span> },
  ];
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.admin")}
        title={t("nav.audit")}
        description={t("audit.description")}
        actions={
          <ExportMenu
            disabled={!data?.total}
            onExport={async (f) => {
              const all = await rpc<{ rows: Row[] }>("audit.list", { ...params, page: 1, pageSize: 200 });
              await exportRows(t("nav.audit"), [...columns.slice(0, 4), { key: "details", label: t("audit.details") }], all.rows, f);
            }}
          />
        }
      />
      <Toolbar>
        <SearchBox value={search} onChange={setSearch} />
        <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
      </Toolbar>
      <DataTable dense rows={data?.rows ?? []} columns={columns} onRowClick={setDetail} empty={t("table.noResults")} />
      <Pagination page={page} pageSize={50} total={data?.total ?? 0} onPage={setPage} />
      <Dialog open={Boolean(detail)} onClose={() => setDetail(null)} title={detail?.action ?? ""} size="md">
        <pre className="max-h-[60vh] overflow-auto rounded-[var(--sv-radius)] bg-raised/60 p-3 text-[12px] whitespace-pre-wrap" dir="ltr">
          {detail ? JSON.stringify({ ...detail, details: safeJson(detail.details) }, null, 2) : ""}
        </pre>
      </Dialog>
    </div>
  );
}

function safeJson(v: unknown) {
  try {
    return typeof v === "string" ? JSON.parse(v) : v;
  } catch {
    return v;
  }
}

/* ------------------------------- Backups ------------------------------- */

export function BackupsPage() {
  const t = useAppStore((s) => s.t);
  const hydrate = useAppStore((s) => s.hydrate);
  const { data, reload } = useRpc<{ items: Row[]; directory: string }>("backup.list");
  const [busy, setBusy] = useState(false);
  const restore = async (payload: Row) => {
    if (!(await confirm({ title: t("backup.restoreTitle"), body: t("backup.restoreBody"), danger: true, confirmLabel: t("backup.restore") }))) return;
    const r = await act(() => rpc<{ restored: boolean }>("backup.restore", payload));
    if (r?.restored) {
      toast.success(t("backup.restored"));
      await hydrate();
    }
  };
  return (
    <div className="sv-fade">
      <PageHeader
        kicker={t("nav.group.admin")}
        title={t("nav.backups")}
        description={t("backup.description")}
        actions={
          <>
            <Button onClick={() => void act(() => rpc("backup.openFolder"))}>
              <FolderOpen size={15} /> {t("backup.openFolder")}
            </Button>
            <Button onClick={() => void restore({ fromFile: true })}>
              <Upload size={15} /> {t("backup.restoreFile")}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                if (await act(() => rpc("backup.create"), t("backup.created"))) void reload();
                setBusy(false);
              }}
            >
              <DatabaseBackup size={15} /> {t("backup.create")}
            </Button>
          </>
        }
      />
      <p className="mb-3 text-[12px] text-muted" dir="auto">
        {t("backup.directory")} <span className="font-mono">{data?.directory}</span>
      </p>
      <DataTable
        rows={data?.items ?? []}
        empty={t("backup.none")}
        columns={[
          { key: "createdAt", label: t("field.date"), type: "datetime" },
          { key: "fileName", label: t("backup.file") },
          { key: "kind", label: t("field.kind"), render: (r) => <Badge tone={r.kind === "manual" ? "accent" : "neutral"}>{t(`backup.kind.${r.kind}`)}</Badge> },
          { key: "size", label: t("backup.size"), render: (r) => `${(r.size / 1024 / 1024).toFixed(2)} Mo` },
          { key: "exists", label: t("backup.available"), type: "boolean" },
        ]}
        actions={(r) => (
          <div className="flex justify-end gap-0.5">
            <Button size="sm" variant="ghost" disabled={!r.exists} title={t("backup.restore")} onClick={() => void restore({ id: r.id })}>
              <RotateCcw size={14} />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={t("common.delete")}
              onClick={async () => {
                if (await confirm({ title: t("common.deleteTitle"), body: t("backup.deleteBody"), danger: true })) if (await act(() => rpc("backup.delete", { id: r.id }), t("common.deleted"))) void reload();
              }}
            >
              <Trash2 size={14} />
            </Button>
          </div>
        )}
      />
    </div>
  );
}

/* ------------------------------- Modules ------------------------------- */

export function ModulesPage() {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const hydrate = useAppStore((s) => s.hydrate);
  const { data, reload } = useRpc<Row[]>("modules.list");
  return (
    <div className="sv-fade">
      <PageHeader kicker={t("nav.group.admin")} title={t("nav.modules")} description={t("modules.description")} />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {(data ?? []).map((m) => (
          <article key={m.id} className="sv-panel flex flex-col gap-2 p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[15px]">{t(`module.${m.id}.name`)}</h2>
                <p className="text-[12px] text-muted">{t(`module.${m.id}.description`)}</p>
              </div>
              <Switch
                checked={m.enabled && m.active}
                disabled={m.required || !m.shipped || !m.licensed || !can("modules.manage")}
                onChange={async (v) => {
                  if (await act(() => rpc("modules.setEnabled", { moduleId: m.id, enabled: v }), t(v ? "modules.enabled" : "modules.disabled"))) {
                    void reload();
                    void hydrate();
                  }
                }}
              />
            </div>
            <div className="mt-auto flex flex-wrap gap-1">
              <Badge>v{m.version}</Badge>
              {m.required ? <Badge tone="accent">{t("modules.required")}</Badge> : null}
              {!m.shipped ? <Badge>{t("modules.notShipped")}</Badge> : !m.licensed ? <Badge tone="warn">{t("modules.notLicensed")}</Badge> : m.active ? <Badge tone="ok">{t("status.active")}</Badge> : <Badge>{t("status.inactive")}</Badge>}
              {m.dependsOn.length ? <Badge>{t("modules.dependsOn", { list: m.dependsOn.map((d: string) => t(`module.${d}.name`)).join(", ") })}</Badge> : null}
            </div>
          </article>
        ))}
      </div>
      <MarketplaceNote />
    </div>
  );
}

function MarketplaceNote() {
  const t = useAppStore((s) => s.t);
  const url = useAppStore((s) => s.boot?.settings.marketplaceUrl);
  return (
    <section className="sv-panel mt-5 p-4 text-[13px]">
      <h2 className="mb-1 text-[15px]">{t("marketplace.title")}</h2>
      <p className="text-muted">{url ? t("marketplace.configured", { url }) : t("marketplace.notConfigured")}</p>
    </section>
  );
}

/* ------------------------------- License ------------------------------- */

export function LicensePage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const hydrate = useAppStore((s) => s.hydrate);
  const { data, reload } = useRpc<LicenseState>("license.state");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const tone = data?.status === "active" ? "ok" : data?.status === "trial" ? "warn" : "danger";
  return (
    <div className="sv-fade space-y-4">
      <PageHeader kicker={t("nav.group.admin")} title={t("nav.license")} description={t("license.description")} />
      {data ? (
        <StatRow>
          <Stat label={t("status.label")} value={<Badge tone={tone}>{t(`license.status.${data.status}`)}</Badge>} hint={data.reason ? t(`license.reason.${data.reason}`) : undefined} />
          <Stat label={t("license.kind")} value={data.kind ? t(`license.kind.${data.kind}`) : "—"} hint={data.customer ?? undefined} />
          <Stat label={t("license.expires")} value={data.expiresAt ? date(data.expiresAt) : t("license.never")} hint={data.daysLeft !== null ? t("license.daysLeft", { n: data.daysLeft }) : undefined} />
          <Stat label={t("license.maxUsers")} value={data.maxUsers} />
        </StatRow>
      ) : null}
      {data ? (
        <section className="sv-panel space-y-2 p-5 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">{t("license.modules")}</span>
            {data.modules.map((m) => (
              <Badge key={m} tone="accent">
                {t(`module.${m}.name`)}
              </Badge>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted">{t("license.machineId")}</span>
            <code className="rounded bg-raised px-1.5 py-0.5 text-[12px]" dir="ltr">
              {data.machineId}
            </code>
            <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(data.machineId).then(() => toast.success(t("common.copied")))}>
              <Copy size={13} />
            </Button>
          </div>
          {data.licenseId ? <p className="text-faint">ID {data.licenseId}</p> : null}
        </section>
      ) : null}
      <section className="sv-panel space-y-3 p-5">
        <h2 className="flex items-center gap-2 text-[15px]">
          <KeyRound size={16} /> {t("license.activate")}
        </h2>
        <p className="text-[13px] text-muted">{t("license.activateHint")}</p>
        <Textarea dir="ltr" className="min-h-[120px] font-mono text-[12px]" value={text} onChange={(e) => setText(e.target.value)} placeholder="SLV1-…" />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="primary"
            loading={busy}
            disabled={text.trim().length < 10}
            onClick={async () => {
              setBusy(true);
              if (await act(() => rpc("license.activate", { license: text.trim() }), t("license.activated"))) {
                setText("");
                void reload();
                void hydrate();
              }
              setBusy(false);
            }}
          >
            <ShieldCheck size={15} /> {t("license.activateAction")}
          </Button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-[var(--sv-radius)] border border-line bg-surface px-3 text-[13px] hover:bg-raised">
            <Upload size={15} /> {t("license.fromFile")}
            <input type="file" accept=".lic,.json,.txt" hidden onChange={(e) => void e.target.files?.[0]?.text().then(setText)} />
          </label>
          {data?.licenseId ? (
            <Button
              variant="ghost"
              onClick={async () => {
                if (await confirm({ title: t("license.deactivate"), body: t("license.deactivateBody"), danger: true })) if (await act(() => rpc("license.deactivate"), t("common.saved"))) (void reload(), void hydrate());
              }}
            >
              {t("license.deactivate")}
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

/* ---------------------------- Notifications ---------------------------- */

export function NotificationsPage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const navigate = useNavigate();
  const { items, reload } = useNotifications();
  const rows = useMemo(() => items.map((n) => ({ ...n, ...notificationText(n) })), [items]);
  return (
    <div className="sv-fade">
      <PageHeader
        title={t("notif.title")}
        actions={
          <Button onClick={async () => (await act(() => rpc("notifications.markRead", { ids: "all" }))) !== undefined && void reload()}>
            <CheckCheck size={15} /> {t("notif.markAll")}
          </Button>
        }
      />
      <DataTable
        rows={rows}
        empty={t("notif.empty")}
        onRowClick={async (n) => {
          if (!n.readAt) await rpc("notifications.markRead", { ids: [n.id] }).catch(() => undefined);
          if (n.link) navigate(n.link);
          else void reload();
        }}
        columns={[
          { key: "createdAt", label: t("field.date"), render: (n) => date(n.createdAt) },
          { key: "title", label: t("notif.subject"), render: (n) => <span className={n.readAt ? "" : "font-semibold"}>{n.title}</span> },
          { key: "body", label: t("field.description") },
          { key: "level", label: t("notif.level"), render: (n) => <Badge tone={n.level === "danger" ? "danger" : n.level === "warning" ? "warn" : "accent"}>{t(`notif.levels.${n.level}`)}</Badge> },
        ]}
      />
    </div>
  );
}
