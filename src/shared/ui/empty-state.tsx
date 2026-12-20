import type { ReactNode } from "react";
import { Inbox, AlertTriangle } from "lucide-react";

export function EmptyState({ title, body, action, icon }: { title: string; body?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="sv-panel sv-fade flex min-h-[220px] flex-col items-start justify-center px-7 py-10">
      <div className="mb-3 text-faint">{icon ?? <Inbox size={28} />}</div>
      <h2 className="text-[18px] text-ink">{title}</h2>
      {body ? <p className="mt-2 max-w-xl text-muted">{body}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="sv-panel sv-fade flex min-h-[180px] flex-col items-start justify-center border-danger/40 px-7 py-8">
      <AlertTriangle size={26} className="mb-3 text-danger" />
      <h2 className="text-[17px] text-ink">{title}</h2>
      {body ? <p className="mt-2 max-w-xl text-muted">{body}</p> : null}
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}
