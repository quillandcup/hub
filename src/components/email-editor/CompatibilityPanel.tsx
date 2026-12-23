"use client";

import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { ORG_TIMEZONE } from "@/lib/config";
import { previewBroadcastCheck, setInboxTick } from "@/app/(admin)/admin/email/actions";
import { INBOX_CHECKLIST, type ChecklistId, type ChecklistTick } from "@/lib/email-compat/checklist";
import type { CompatCheck, CompatIssue } from "@/lib/email-compat/types";
import type { BroadcastEditorHandle } from "./BroadcastEditor";

/** How long after the last keystroke the check runs. */
const DEBOUNCE_MS = 1200;

type Props = {
  editor: MutableRefObject<BroadcastEditorHandle | null>;
  subject: string;
  preheader: string;
  /** Goes up by one each time the writer changes the email, so the check runs again. */
  changes: number;
  /** The result for what is saved (from loading the draft, and from every save, test and send). */
  saved: CompatCheck | null;
  broadcastId: string | null;
  ticks: ChecklistTick[];
  onTicks: (ticks: ChecklistTick[]) => void;
  /** Tells the page how many errors the check on screen has, so it can hold the real send back. */
  onErrors: (errors: number) => void;
};

/**
 * "Check compatibility": what mail apps will do with this email, in plain words, and the list of real inboxes still to look at. It checks
 * as the person writes (the same server check a send uses, on the same final render), shows what the last save found when the page
 * opens, and never stops anyone from writing or saving. Errors hold back the real send, not a test to yourself.
 */
export default function CompatibilityPanel({ editor, subject, preheader, changes, saved, broadcastId, ticks, onTicks, onErrors }: Props) {
  // The check of what is on screen, and the saved result it was made after: a newer save makes it stale and hides it.
  const [live, setLive] = useState<{ check: CompatCheck; after: CompatCheck | null } | null>(null);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const run = useRef(0);
  const savedRef = useRef(saved);
  useEffect(() => {
    savedRef.current = saved;
  });
  const shown = live && live.after === saved ? live.check : saved;

  useEffect(() => {
    if (changes === 0) return;
    const mine = ++run.current;
    const timer = setTimeout(async () => {
      if (!editor.current) return;
      setChecking(true);
      try {
        const rendered = await editor.current.render({ preheader, allowSamplePictures: true });
        if (mine !== run.current) return;
        if (!rendered.ok) return setNote(rendered.error);
        const result = await previewBroadcastCheck({ subject, preheader, html: rendered.html, text: rendered.text });
        if (mine !== run.current) return;
        if ("error" in result) return setNote(result.error);
        setNote(null);
        setLive({ check: result.check, after: savedRef.current });
      } catch {
        if (mine === run.current) setNote("Could not check just now. It runs again when you save.");
      } finally {
        if (mine === run.current) setChecking(false);
      }
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [changes, subject, preheader, editor]);

  useEffect(() => onErrors(shown?.errors ?? 0), [shown, onErrors]);

  const errors = shown?.issues.filter((i) => i.severity === "error") ?? [];
  const warnings = shown?.issues.filter((i) => i.severity === "warning") ?? [];

  return (
    <section aria-label="Check compatibility" className="rounded border border-slate-300 p-4 dark:border-slate-600">
      <h2 className="text-lg font-semibold">Check compatibility</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
        What Gmail, Apple Mail, Outlook, Yahoo and Samsung Email will do with this email. It updates as you write. Problems below stop the send to everyone; a test to yourself always works.
      </p>

      <p aria-live="polite" className="mt-3 text-sm font-medium">
        {checking ? "Checking…" : !shown ? "Not checked yet. Save the draft or start writing." : errors.length === 0 && warnings.length === 0 ? "All clear: nothing to fix." : `${errors.length} ${errors.length === 1 ? "problem" : "problems"}, ${warnings.length} ${warnings.length === 1 ? "warning" : "warnings"}.`}
      </p>
      {note && <p className="mt-1 text-sm text-slate-700 dark:text-slate-300">{note}</p>}

      {errors.length > 0 && <IssueList heading="Problems to fix before sending to everyone" issues={errors} tone="error" />}
      {warnings.length > 0 && <IssueList heading="Worth a look" issues={warnings} tone="warning" />}

      {shown && (
        <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">
          Checked with {shown.dataVersion || "our own rules"}. This is the best a computer can do. Outlook for Windows draws email with Word&rsquo;s engine, and nothing free can imitate it: only a real Outlook shows what it does.
        </p>
      )}

      <Checklist broadcastId={broadcastId} ticks={ticks} onTicks={onTicks} />
    </section>
  );
}

const TONE = {
  error: "border-red-300 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100",
  warning: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100",
} as const;

function IssueList({ heading, issues, tone }: { heading: string; issues: CompatIssue[]; tone: "error" | "warning" }) {
  return (
    <div className="mt-3">
      <h3 className="text-sm font-semibold">{heading}</h3>
      <ul className="mt-2 space-y-2">
        {issues.map((issue, index) => (
          <li key={`${issue.id}-${index}`} className={`rounded border p-3 text-sm ${TONE[tone]}`}>
            <p className="font-medium">
              <span className="mr-2 rounded bg-white/70 px-1.5 py-0.5 text-xs font-semibold uppercase dark:bg-black/30">{tone === "error" ? "Problem" : "Warning"}</span>
              {issue.title}
            </p>
            <p className="mt-1">{issue.detail}</p>
            {issue.clients.length > 0 && <p className="mt-1">Affects: {issue.clients.join(", ")}.</p>}
            {issue.where && <p className="mt-1">Near: &ldquo;{issue.where}&rdquo;</p>}
            {issue.fix && <p className="mt-1">What to do: {issue.fix}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const when = (iso: string) => new Intl.DateTimeFormat("en-US", { timeZone: ORG_TIMEZONE, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** The apps someone opened a test in, saved on the draft with who and when. Never blocks anything. */
function Checklist({ broadcastId, ticks, onTicks }: { broadcastId: string | null; ticks: ChecklistTick[]; onTicks: (ticks: ChecklistTick[]) => void }) {
  const [error, setError] = useState<string | null>(null);

  async function toggle(item: ChecklistId, on: boolean) {
    if (!broadcastId) return;
    setError(null);
    const result = await setInboxTick(broadcastId, item, on);
    if ("error" in result) return setError(result.error);
    onTicks(result.ticks);
  }

  return (
    <fieldset className="mt-5">
      <legend className="text-sm font-semibold">Looked at in a real inbox</legend>
      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
        No tool can show you everything. Send a test to yourself, open it in each app you have, and tick it here. It is saved with the email and does not stop a send.
      </p>
      <ul className="mt-2 space-y-1">
        {INBOX_CHECKLIST.map((item) => {
          const tick = ticks.find((t) => t.id === item.id);
          return (
            <li key={item.id} className="text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" disabled={!broadcastId} checked={Boolean(tick)} onChange={(e) => toggle(item.id, e.target.checked)} />
                <span>
                  {item.label}
                  {tick && <span className="block text-xs text-slate-600 dark:text-slate-300">Checked by {tick.by}, {when(tick.at)}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {!broadcastId && <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Save the draft to start ticking.</p>}
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
    </fieldset>
  );
}
