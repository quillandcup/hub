"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import Icon from "@/components/Icon";
import type { BroadcastEditorHandle } from "@/components/email-editor/BroadcastEditor";
import { EXCLUSION_LABELS, EXCLUSION_REASONS } from "@/lib/email-broadcasts-labels";
import { getBroadcastAudience, previewBroadcast, saveBroadcast, sendBroadcast, sendTestBroadcastToMe, type AudienceSummary } from "./actions";
import type { Json } from "@/lib/data/database.types";
import type { JSONContent } from "@tiptap/core";

// The editor needs the browser (it is built on a rich-text engine), so it loads there only.
const BroadcastEditor = dynamic(() => import("@/components/email-editor/BroadcastEditor"), {
  ssr: false,
  loading: () => <p className="text-sm text-slate-600 dark:text-slate-300">Loading the editor…</p>,
});

type Props = {
  broadcast: { id: string; subject: string; preheader: string; content: Json; sentCount: number } | null;
  /** What a new email starts with (a single column). */
  starterHtml: string;
  dailyCap: number;
};

const FIELD = "mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900";
/** Keeps password managers from drawing their icon in plain text fields. */
const NO_AUTOFILL = { autoComplete: "off", "data-1p-ignore": true, "data-lpignore": "true", "data-form-type": "other" } as const;
const BUTTON = "inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";

export default function BroadcastCompose({ broadcast, starterHtml, dailyCap }: Props) {
  const editor = useRef<BroadcastEditorHandle | null>(null);
  const [id, setId] = useState<string | null>(broadcast?.id ?? null);
  const [subject, setSubject] = useState(broadcast?.subject ?? "");
  const [preheader, setPreheader] = useState(broadcast?.preheader ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [preview, setPreview] = useState<{ subject: string; html: string } | null>(null);
  const [audience, setAudience] = useState<AudienceSummary | null>(null);
  const [limit, setLimit] = useState("");
  const [confirming, setConfirming] = useState(false);

  const say = (kind: "ok" | "error", text: string) => setNotice({ kind, text });
  const parsedLimit = limit.trim() ? Math.max(1, Math.floor(Number(limit))) : undefined;

  /** Saves what is on screen and answers the saved email's id, or says why it could not. */
  async function persist(): Promise<string | null> {
    if (!editor.current) {
      say("error", "The editor is still loading.");
      return null;
    }
    const rendered = await editor.current.render({ preheader });
    if (!rendered.ok) {
      say("error", rendered.error);
      return null;
    }
    const saved = await saveBroadcast(id, { subject, preheader, content: rendered.json as Json, html: rendered.html, text: rendered.text });
    if ("error" in saved) {
      say("error", saved.error);
      return null;
    }
    setId(saved.id);
    // Keep the address in step so a reload opens this email.
    window.history.replaceState(null, "", `/admin/email?id=${saved.id}`);
    return saved.id;
  }

  async function run<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
    setBusy(label);
    setNotice(null);
    try {
      return await work();
    } finally {
      setBusy(null);
    }
  }

  const save = () =>
    run("save", async () => {
      if (await persist()) say("ok", "Saved.");
    });

  const showPreview = () =>
    run("preview", async () => {
      const savedId = await persist();
      if (!savedId) return;
      const result = await previewBroadcast(savedId);
      if ("error" in result) return say("error", result.error);
      setPreview(result);
    });

  const sendTest = () =>
    run("test", async () => {
      const savedId = await persist();
      if (!savedId) return;
      const result = await sendTestBroadcastToMe(savedId);
      if ("error" in result) return say("error", result.error);
      say("ok", `Test sent to ${result.sentTo}. Open it in Gmail, Apple Mail and Outlook before the real send.`);
    });

  const checkAudience = () =>
    run("audience", async () => {
      const result = await getBroadcastAudience(id, parsedLimit);
      if ("error" in result) return say("error", result.error);
      setAudience(result);
    });

  const askToSend = () =>
    run("send", async () => {
      const savedId = await persist();
      if (!savedId) return;
      const result = await getBroadcastAudience(savedId, parsedLimit);
      if ("error" in result) return say("error", result.error);
      setAudience(result);
      if (result.batchSize === 0) return say("error", result.capRemaining === 0 ? "Today's sending limit is used up. Try again tomorrow." : "There is nobody to send to right now.");
      setConfirming(true);
    });

  async function confirmSend(): Promise<string | null> {
    if (!id || !audience) return "Save the email first.";
    const result = await sendBroadcast(id, audience.batchSize, parsedLimit);
    if ("error" in result) return result.error;
    say(
      result.failed > 0 ? "error" : "ok",
      `Sent to ${result.sent} ${result.sent === 1 ? "person" : "people"}${result.failed > 0 ? `; ${result.failed} failed${result.stoppedBecause ? ` and the run stopped (${result.stoppedBecause})` : ""}` : ""}. ${result.remaining} left to send: run it again to continue.`,
    );
    setAudience(null);
    return null;
  }

  return (
    <div className="space-y-6">
      <div className="@container">
      <div className="grid gap-4 @pair:grid-cols-2">
        <label className="block text-sm font-medium">
          Subject
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} className={FIELD} {...NO_AUTOFILL} />
        </label>
        <label className="block text-sm font-medium">
          Preview text
          <input value={preheader} onChange={(e) => setPreheader(e.target.value)} maxLength={300} className={FIELD} {...NO_AUTOFILL} />
          <span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">The line mail apps show beside the subject.</span>
        </label>
      </div>
      </div>

      <BroadcastEditor initialContent={(broadcast?.content as JSONContent | undefined) ?? starterHtml} onChange={() => setNotice(null)} handleRef={editor} />

      <div className="flex flex-wrap gap-2">
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={save}>
          <Icon name="save" /> Save draft
        </button>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={showPreview}>
          <Icon name="eye" /> Preview
        </button>
        <button type="button" className={BUTTON} disabled={busy !== null} onClick={sendTest}>
          <Icon name="send" /> Send a test to me
        </button>
      </div>

      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-sm text-red-700 dark:text-red-400" : "text-sm text-green-800 dark:text-green-400"}>
          {notice.text}
        </p>
      )}

      {preview && (
        <section aria-label="Preview">
          <h2 className="text-lg font-semibold">Preview</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300">Subject: {preview.subject}</p>
          {/* An empty sandbox: the email's own markup can't run anything here. */}
          <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="mt-2 h-[32rem] w-full rounded border border-slate-300 bg-white dark:border-slate-600" />
        </section>
      )}

      <section aria-label="Audience" className="rounded border border-slate-300 p-4 dark:border-slate-600">
        <h2 className="text-lg font-semibold">Who gets it</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
          Former members who are subscribed in Kajabi, have not turned these emails off in the Hub, and whose address has not bounced. At most {dailyCap} emails go out in any 24 hours.
        </p>
        <button type="button" className={`${BUTTON} mt-3`} disabled={busy !== null} onClick={checkAudience}>
          Check who would get it
        </button>
        {audience && (
          <>
          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Who is subscribed comes from Kajabi as of that import: if it is old, run the Kajabi import before sending.</p>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between gap-4">
              <dt>Former members with an address</dt>
              <dd>{audience.total}</dd>
            </div>
            <div className="flex justify-between gap-4 font-semibold">
              <dt>Would get it</dt>
              <dd>{audience.eligible}</dd>
            </div>
            {EXCLUSION_REASONS.map((reason) => (
              <div key={reason} className="flex justify-between gap-4 text-slate-700 dark:text-slate-300">
                <dt>Left out: {EXCLUSION_LABELS[reason]}</dt>
                <dd>{audience.excluded[reason]}</dd>
              </div>
            ))}
            <div className="flex justify-between gap-4 pt-2">
              <dt>Kajabi contacts last imported</dt>
              <dd>{audience.consentAsOf ?? "never"}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>Sent in the last 24 hours</dt>
              <dd>{audience.sentLast24h}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>This run would send</dt>
              <dd>{audience.batchSize}</dd>
            </div>
          </dl>
          </>
        )}
        <label className="mt-5 flex flex-col gap-1 text-sm font-medium">
          Send at most (optional)
          <input value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className={`${FIELD} mt-0 max-w-40`} {...NO_AUTOFILL} />
          <span className="text-xs font-normal text-slate-600 dark:text-slate-300">Leave empty to send as many as today&rsquo;s limit allows. Run it again tomorrow for the rest.</span>
        </label>
        <button type="button" className={`${BUTTON} mt-4 border-plum-600 bg-plum-600 text-white hover:bg-plum-700 dark:hover:bg-plum-700`} disabled={busy !== null} onClick={askToSend}>
          <Icon name="send" /> Send to former members…
        </button>
      </section>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={confirmSend}
        title={`Send this email to ${audience?.batchSize ?? 0} people?`}
        body={
          <>
            This emails {audience?.batchSize ?? 0} former members now. It can&rsquo;t be undone. If some are left over, running it again sends only to those who have not got it yet.
          </>
        }
        confirmLabel="Send email"
        requireText={String(audience?.batchSize ?? 0)}
      />
    </div>
  );
}
