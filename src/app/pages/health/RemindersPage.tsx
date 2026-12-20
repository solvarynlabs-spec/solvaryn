import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { todayIso } from "@shared/calc";
import { useAppStore } from "@/core/app-store";
import { errorMessage, useRpc } from "@/lib/hooks";
import { Button } from "@/shared/ui/button";
import { Input, Select } from "@/shared/ui/input";
import { Badge, Stat, StatRow } from "@/shared/ui/misc";
import { PageHeader } from "@/shared/ui/page-header";
import { ErrorState } from "@/shared/ui/empty-state";
import { DataTable } from "@/shared/data/DataTable";
import type { Row } from "@/shared/data/ResourcePage";

/** Turns a local Algerian number (0XXXXXXXXX) or an international one into the digits wa.me expects. */
export function whatsappNumber(phone: unknown): string | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && d.startsWith("0")) d = `213${d.slice(1)}`;
  if (d.length === 9 && /^[5-7]/.test(d)) d = `213${d}`;
  return d.length >= 10 && d.length <= 15 ? d : null;
}

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Remembers on this computer which reminders were already sent. */
function useSent(scope: string) {
  const key = `solvaryn.reminders.${scope}`;
  const [sent, setSent] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || "{}") as Record<string, string>;
    } catch {
      return {};
    }
  });
  useEffect(() => {
    // Forget marks older than 60 days.
    const limit = addDays(todayIso(), -60);
    const kept = Object.fromEntries(Object.entries(sent).filter(([, d]) => d >= limit));
    localStorage.setItem(key, JSON.stringify(kept));
  }, [key, sent]);
  return [sent, (id: string) => setSent((s) => ({ ...s, [id]: todayIso() }))] as const;
}

function SendCell({ phone, text, sent, onSent }: { phone: unknown; text: string; sent: boolean; onSent: () => void }) {
  const t = useAppStore((s) => s.t);
  const number = whatsappNumber(phone);
  if (!number) return <Badge tone="neutral">{t("reminders.noPhone")}</Badge>;
  return (
    <div className="flex items-center gap-2">
      <Button
        size="sm"
        variant={sent ? "secondary" : "primary"}
        onClick={() => {
          window.open(`https://wa.me/${number}?text=${encodeURIComponent(text)}`, "_blank");
          onSent();
        }}
      >
        <MessageCircle size={14} /> {sent ? t("reminders.sendAgain") : t("reminders.send")}
      </Button>
      {sent ? (
        <span className="inline-flex items-center gap-1 text-[12px] text-muted">
          <CheckCircle2 size={13} /> {t("reminders.sent")}
        </span>
      ) : null}
    </div>
  );
}

export function CareRemindersPage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const num = useAppStore((s) => s.num);
  const [day, setDay] = useState(() => addDays(todayIso(), 1));
  const company = useRpc<Row>("company.get");
  const { data, error } = useRpc<Row[]>("care.agenda", { from: day, to: day });
  const [sent, markSent] = useSent("care");
  const rows = useMemo(() => (data ?? []).filter((r) => r.status === "scheduled" || r.status === "confirmed"), [data]);
  const message = (r: Row) =>
    t("reminders.care.message", {
      name: r.patientName,
      date: date(r.date),
      time: r.time,
      who: r.practitionerName ? t("reminders.care.with", { name: r.practitionerName }) : "",
      company: company.data?.name ?? "",
    }).trim();
  const done = rows.filter((r) => sent[`${r.id}:${r.date}`]).length;
  const columns = [
    { key: "time", label: t("field.time") },
    { key: "patientName", label: t("field.patientId") },
    { key: "patientPhone", label: t("field.phone") },
    { key: "practitionerName", label: t("field.practitionerId") },
    { key: "reason", label: t("field.reason") },
    {
      key: "send",
      label: t("reminders.whatsapp"),
      render: (r: Row) => <SendCell phone={r.patientPhone} text={message(r)} sent={Boolean(sent[`${r.id}:${r.date}`])} onSent={() => markSent(`${r.id}:${r.date}`)} />,
      exportValue: () => "",
    },
  ];
  return (
    <div className="sv-fade space-y-4">
      <PageHeader
        kicker={t("nav.group.care")}
        title={t("reminders.title")}
        description={t("reminders.care.hint")}
        actions={
          <>
            <Button variant="secondary" onClick={() => setDay(addDays(todayIso(), 1))}>
              {t("reminders.tomorrow")}
            </Button>
            <Input type="date" className="w-auto" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} aria-label={t("field.date")} />
          </>
        }
      />
      <StatRow>
        <Stat label={t("reminders.appointments", { date: date(day) })} value={num(rows.length, 0)} />
        <Stat label={t("reminders.sentCount")} value={num(done, 0)} tone={done && done === rows.length ? "ok" : undefined} />
      </StatRow>
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : null}
      <DataTable rows={rows} rowKey={(r) => r.id} columns={columns} empty={t("reminders.care.empty")} />
      <p className="text-[12px] text-muted">{t("reminders.privacy")}</p>
    </div>
  );
}

export function VetRemindersPage() {
  const t = useAppStore((s) => s.t);
  const date = useAppStore((s) => s.date);
  const num = useAppStore((s) => s.num);
  const [days, setDays] = useState(14);
  const company = useRpc<Row>("company.get");
  const { data, error } = useRpc<Row[]>("vet.vaccines.due", { days });
  const [sent, markSent] = useSent("vet");
  const rows = data ?? [];
  const message = (r: Row) =>
    t("reminders.vet.message", { owner: r.ownerName ?? "", vaccine: r.vaccine, animal: r.animalName, date: date(r.nextDue), company: company.data?.name ?? "" }).trim();
  const done = rows.filter((r) => sent[`${r.id}:${r.nextDue}`]).length;
  const columns = [
    { key: "nextDue", label: t("field.nextDue"), render: (r: Row) => <Badge tone={r.daysLeft < 0 ? "danger" : r.daysLeft <= 7 ? "warn" : "neutral"}>{date(r.nextDue)}</Badge> },
    { key: "animalName", label: t("field.animalId") },
    { key: "vaccine", label: t("field.vaccine") },
    { key: "ownerName", label: t("field.ownerName") },
    { key: "ownerPhone", label: t("field.ownerPhone") },
    {
      key: "send",
      label: t("reminders.whatsapp"),
      render: (r: Row) => <SendCell phone={r.ownerPhone} text={message(r)} sent={Boolean(sent[`${r.id}:${r.nextDue}`])} onSent={() => markSent(`${r.id}:${r.nextDue}`)} />,
      exportValue: () => "",
    },
  ];
  return (
    <div className="sv-fade space-y-4">
      <PageHeader
        kicker={t("nav.group.care")}
        title={t("reminders.title")}
        description={t("reminders.vet.hint")}
        actions={
          <Select className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label={t("pharmacy.horizon")}>
            {[7, 14, 30, 60].map((d) => (
              <option key={d} value={d}>
                {t("pharmacy.withinDays", { n: d })}
              </option>
            ))}
          </Select>
        }
      />
      <StatRow>
        <Stat label={t("reminders.vet.due")} value={num(rows.length, 0)} />
        <Stat label={t("reminders.sentCount")} value={num(done, 0)} tone={done && done === rows.length ? "ok" : undefined} />
      </StatRow>
      {error ? <ErrorState title={t("error.loadFailed")} body={errorMessage(error)} /> : null}
      <DataTable rows={rows} rowKey={(r) => r.id} columns={columns} empty={t("reminders.vet.empty")} />
      <p className="text-[12px] text-muted">{t("reminders.privacy")}</p>
    </div>
  );
}
