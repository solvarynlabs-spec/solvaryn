import { useEffect, useMemo, useState } from "react";
import { RESOURCES, type FieldDef, type ResourceId } from "@shared/resources";
import { useAppStore } from "@/core/app-store";
import { rpc, RpcError } from "@/lib/rpc";
import { errorMessage } from "@/lib/hooks";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Field, Input, Select, Switch, Textarea } from "../ui/input";
import { toast } from "../ui/toast";
import { cn } from "../lib/cn";
import { fieldLabel, fromFormValues, optionLabel, toFormValues, validationText, type FormValues } from "./resource-utils";

type Options = Record<string, { id: string; label: string }[]>;

export function useRefOptions(resource: ResourceId, enabled = true): Options {
  const [options, setOptions] = useState<Options>({});
  useEffect(() => {
    if (!enabled) return;
    const refs = RESOURCES[resource].fields.filter((f) => f.type === "ref" && f.ref);
    let cancelled = false;
    void Promise.all(
      refs.map(async (f) => [f.key, await rpc<{ id: string; label: string }[]>("resource.options", { resource: f.ref, limit: 500 }).catch(() => [])] as const),
    ).then((entries) => {
      if (!cancelled) setOptions(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [resource, enabled]);
  return options;
}

export function ResourceForm({
  resource,
  id,
  open,
  onClose,
  onSaved,
  defaults,
  hidden = [],
}: {
  resource: ResourceId;
  id: string | null;
  open: boolean;
  onClose: () => void;
  onSaved: (row: Record<string, unknown>) => void;
  defaults?: Record<string, unknown>;
  hidden?: string[];
}) {
  const t = useAppStore((s) => s.t);
  const can = useAppStore((s) => s.can);
  const def = RESOURCES[resource];
  const options = useRefOptions(resource, open);
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [readOnlyRow, setReadOnlyRow] = useState<Record<string, unknown> | null>(null);
  const editable = can(def.write);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    if (!id) {
      const base = toFormValues(resource, null, can);
      for (const [k, v] of Object.entries(defaults ?? {})) base[k] = typeof v === "boolean" ? v : v === null || v === undefined ? "" : String(v);
      setValues(base);
      setReadOnlyRow(null);
      return;
    }
    setLoading(true);
    rpc<Record<string, unknown>>("resource.get", { resource, id })
      .then((row) => {
        setValues(toFormValues(resource, row, can));
        setReadOnlyRow(row);
      })
      .catch((e) => {
        toast.error(errorMessage(e));
        onClose();
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id, resource]);

  const fields = useMemo(
    () => def.fields.filter((f) => !hidden.includes(f.key) && (!f.sensitive || can(f.sensitive)) && !(f.readOnly && !id)),
    [def, hidden, can, id],
  );

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const { payload, errors: localErrors } = fromFormValues(resource, values, can);
    if (Object.keys(localErrors).length) {
      setErrors(localErrors);
      return;
    }
    setSaving(true);
    try {
      const row = await rpc<Record<string, unknown>>("resource.save", { resource, id: id ?? undefined, values: payload });
      toast.success(t("common.saved"));
      onSaved(row);
      onClose();
    } catch (error) {
      if (error instanceof RpcError && Object.keys(error.fields).length) setErrors(error.fields);
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size={fields.length > 10 ? "lg" : "md"}
      title={id ? t(`res.${resource}.edit`) : t(`res.${resource}.new`)}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          {editable ? (
            <Button variant="primary" loading={saving} onClick={() => void submit()}>
              {t("common.save")}
            </Button>
          ) : null}
        </>
      }
    >
      {loading ? (
        <div className="py-10 text-center text-muted">{t("common.loading")}</div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className={cn("grid gap-x-4 gap-y-3", fields.length > 10 ? "md:grid-cols-3" : "md:grid-cols-2")}>
          {fields.map((f) => (
            <FieldInput
              key={f.key}
              resource={resource}
              field={f}
              value={f.readOnly ? String(readOnlyRow?.[f.key] ?? "") : values[f.key]}
              error={errors[f.key] ? validationText(errors[f.key]) : null}
              options={options[f.key] ?? []}
              disabled={!editable || Boolean(f.readOnly)}
              onChange={(v) => {
                setValues((prev) => ({ ...prev, [f.key]: v }));
                if (errors[f.key]) setErrors((prev) => ({ ...prev, [f.key]: "" }));
              }}
            />
          ))}
          <button type="submit" hidden />
        </form>
      )}
    </Dialog>
  );
}

function FieldInput({
  resource,
  field,
  value,
  error,
  options,
  disabled,
  onChange,
}: {
  resource: string;
  field: FieldDef;
  value: string | boolean | undefined;
  error: string | null;
  options: { id: string; label: string }[];
  disabled: boolean;
  onChange: (v: string | boolean) => void;
}) {
  const t = useAppStore((s) => s.t);
  const currency = useAppStore((s) => s.boot?.settings.currency ?? "DZD");
  const label = fieldLabel(resource, field.key);
  const wide = field.wide || field.type === "textarea";
  const common = { "aria-invalid": Boolean(error), disabled, "aria-label": label };
  const str = typeof value === "string" ? value : "";

  if (field.type === "boolean") {
    return (
      <div className={cn("flex items-end pb-2", wide && "md:col-span-full")}>
        <Switch checked={Boolean(value)} onChange={onChange} label={label} disabled={disabled} />
      </div>
    );
  }

  let control: React.ReactNode;
  switch (field.type) {
    case "textarea":
      control = <Textarea {...common} value={str} maxLength={field.maxLength} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "select":
      control = (
        <Select {...common} value={str} onChange={(e) => onChange(e.target.value)}>
          {!field.required ? <option value="">—</option> : null}
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>
              {optionLabel(field.key, o)}
            </option>
          ))}
        </Select>
      );
      break;
    case "ref":
      control = (
        <Select {...common} value={str} onChange={(e) => onChange(e.target.value)}>
          <option value="">{field.required ? t("common.choose") : "—"}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
          {str && !options.some((o) => o.id === str) ? <option value={str}>…</option> : null}
        </Select>
      );
      break;
    case "date":
      control = <Input {...common} type="date" value={str} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "money":
    case "percent":
    case "number":
    case "integer":
      control = (
        <div className="relative">
          <Input
            {...common}
            inputMode="decimal"
            className={cn("sv-num text-end", (field.type === "money" || field.type === "percent") && "pe-12")}
            value={str}
            onChange={(e) => onChange(e.target.value.replace(/[^\d.,\s-]/g, ""))}
          />
          {field.type === "money" || field.type === "percent" ? (
            <span className="pointer-events-none absolute inset-y-0 end-3 grid place-items-center text-[12px] text-faint">{field.type === "money" ? currency : "%"}</span>
          ) : null}
        </div>
      );
      break;
    default:
      control = (
        <Input
          {...common}
          type={field.type === "email" ? "email" : field.type === "phone" ? "tel" : "text"}
          dir={field.type === "email" || field.type === "phone" ? "ltr" : undefined}
          value={str}
          maxLength={field.maxLength}
          placeholder={field.readOnly || (field.key === "sku" || field.key === "code" || field.key === "matricule") ? t("form.autoCode") : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
  return (
    <Field label={label} error={error} required={field.required} className={cn(wide && "md:col-span-full")}>
      {control}
    </Field>
  );
}
