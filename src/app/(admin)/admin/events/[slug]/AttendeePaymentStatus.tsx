import type { EventPaymentStatus, EventPaymentStatusKind } from "@/lib/event-payment-status";

const TONE: Record<EventPaymentStatusKind, string> = {
  behind: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  deposit_only: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  on_track: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  paid: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};

/** An attendee's overall payment standing for the event, with the plan and invoice lines under it when opened. */
export default function AttendeePaymentStatus({ payment }: { payment: EventPaymentStatus }) {
  return (
    <details className="w-full text-xs">
      <summary className="cursor-pointer list-none">
        <span className={`inline-block rounded px-1.5 py-0.5 font-medium ${TONE[payment.kind]}`}>{payment.headline}</span>
      </summary>
      <ul className="mt-1 space-y-0.5 text-slate-500 dark:text-slate-400">
        {payment.details.map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ul>
    </details>
  );
}
