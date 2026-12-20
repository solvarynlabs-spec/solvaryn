import { Link } from "react-router-dom";
import { Activity, CalendarClock, Clock, FlaskConical, Hourglass, PawPrint, Pill, Smile, Syringe, UserRound, Wallet } from "lucide-react";
import { useAppStore } from "@/core/app-store";
import { optionLabel } from "@/shared/data/resource-utils";
import { Badge, Stat, StatRow } from "@/shared/ui/misc";

export interface HealthSummary {
  care?: { todayAppointments: number; waiting: number; patients: number; newPatients: number; monthVisits: number };
  today?: { id: string; time: string; status: string; reason: string | null; patientName: string; practitionerName: string | null }[];
  income?: { month: number; unpaid: number };
  dental?: { planned: number; inProgress: number };
  lab?: { pending: number; toValidate: number; urgent: number; month: number };
  physio?: { activePlans: number; todaySessions: number; monthSessions: number };
  pharmacy?: { expired: number; expiringSoon: number; pendingPrescriptions: number; monthInsured: number };
  vet?: { animals: number; todayVisits: number; monthVisits: number; monthIncome: number; vaccinesDue: number };
}

const TONE: Record<string, "neutral" | "ok" | "warn" | "danger" | "accent"> = { scheduled: "neutral", confirmed: "accent", arrived: "warn", done: "ok" };

/** Health editions: activity of the day, shown at the top of the dashboard. */
export function HealthPanel({ data }: { data: HealthSummary }) {
  const t = useAppStore((s) => s.t);
  const money = useAppStore((s) => s.money);
  const num = useAppStore((s) => s.num);
  const n = (v: number | undefined) => num(v ?? 0, 0);

  return (
    <div className="space-y-5">
      <StatRow>
        {data.care ? <Stat icon={<CalendarClock size={16} />} label={t("care.appointmentsOfDay")} value={n(data.care.todayAppointments)} hint={t("care.waitingCount", { n: data.care.waiting })} /> : null}
        {data.care ? <Stat icon={<UserRound size={16} />} label={t("res.patients.title")} value={n(data.care.patients)} hint={t("care.newThisMonth", { n: data.care.newPatients })} /> : null}
        {data.income ? <Stat icon={<Wallet size={16} />} label={t("care.monthIncome")} value={money(data.income.month)} hint={`${t("care.unpaid")} ${money(data.income.unpaid)}`} tone={data.income.unpaid > 0 ? "warn" : undefined} /> : null}
        {data.lab ? <Stat icon={<FlaskConical size={16} />} label={t("lab.pending")} value={n(data.lab.pending)} hint={t("lab.urgentCount", { n: data.lab.urgent })} tone={data.lab.urgent ? "danger" : undefined} /> : null}
        {data.dental ? <Stat icon={<Smile size={16} />} label={t("dental.plannedCount")} value={n(data.dental.planned)} hint={t("dental.inProgressCount", { n: data.dental.inProgress })} /> : null}
        {data.physio ? <Stat icon={<Activity size={16} />} label={t("physio.activePlans")} value={n(data.physio.activePlans)} hint={t("physio.todaySessions", { n: data.physio.todaySessions })} /> : null}
        {data.pharmacy ? <Stat icon={<Hourglass size={16} />} label={t("pharmacy.expired")} value={n(data.pharmacy.expired)} tone={data.pharmacy.expired ? "danger" : undefined} hint={t("pharmacy.soonCount", { n: data.pharmacy.expiringSoon })} /> : null}
        {data.pharmacy ? <Stat icon={<Pill size={16} />} label={t("pharmacy.pendingPrescriptions")} value={n(data.pharmacy.pendingPrescriptions)} hint={`${t("pharmacy.monthInsured")} ${money(data.pharmacy.monthInsured)}`} /> : null}
        {data.vet ? <Stat icon={<PawPrint size={16} />} label={t("res.animals.title")} value={n(data.vet.animals)} hint={t("vet.todayVisits", { n: data.vet.todayVisits })} /> : null}
        {data.vet ? <Stat icon={<Syringe size={16} />} label={t("vet.vaccinesDue")} value={n(data.vet.vaccinesDue)} tone={data.vet.vaccinesDue ? "warn" : undefined} hint={`${t("care.monthIncome")} ${money(data.vet.monthIncome)}`} /> : null}
      </StatRow>

      {data.today ? (
        <section className="sv-panel">
          <div className="flex items-center justify-between border-b border-line px-5 py-3">
            <h2 className="text-[15px]">{t("care.todayList")}</h2>
            <Link to="/care/agenda" className="text-[12px] text-accent hover:underline">
              {t("care.openAgenda")}
            </Link>
          </div>
          {data.today.length ? (
            <div className="divide-y divide-line">
              {data.today.map((a) => (
                <div key={a.id} className="flex items-center gap-4 px-5 py-2.5 text-[13px]">
                  <span className="sv-num inline-flex w-14 items-center gap-1 font-semibold">
                    <Clock size={12} className="text-faint" /> {a.time}
                  </span>
                  <span className="flex-1 truncate">
                    <span className="font-medium">{a.patientName}</span>
                    {a.reason ? <span className="text-muted"> — {a.reason}</span> : null}
                  </span>
                  {a.practitionerName ? <span className="hidden text-muted md:inline">{a.practitionerName}</span> : null}
                  <Badge tone={TONE[a.status] ?? "neutral"}>{optionLabel("status", a.status)}</Badge>
                </div>
              ))}
            </div>
          ) : (
            <p className="px-5 py-6 text-muted">{t("care.noAppointments")}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
