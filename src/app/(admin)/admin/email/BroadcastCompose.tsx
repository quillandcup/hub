"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useRef, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import Icon from "@/components/Icon";
import LifecycleButton from "@/components/LifecycleButton";
import Modal from "@/components/Modal";
import type { BroadcastEditorHandle } from "@/components/email-editor/BroadcastEditor";
import CompatibilityPanel from "@/components/email-editor/CompatibilityPanel";
import PreviewFrame from "@/components/email-editor/PreviewFrame";
import { untickedLabels, type ChecklistTick } from "@/lib/email-compat/checklist";
import type { CompatCheck } from "@/lib/email-compat/types";
import LayoutPicker, { LayoutDetailsDialog, type PickerLayout } from "@/components/email-editor/LayoutPicker";
import { BUILT_IN_LAYOUTS } from "@/components/email-editor/layouts";
import { deleteEmailLayout, renameEmailLayout, saveEmailLayout } from "./layout-actions";
import { EXCLUSION_LABELS, EXCLUSION_REASONS } from "@/lib/email-broadcasts-labels";
import { getBroadcastAudience, previewBroadcast, saveBroadcast, sendBroadcast, sendTestBroadcastToMe, type AudienceSummary } from "./actions";
import type { Json } from "@/lib/data/database.types";
import type { JSONContent } from "@tiptap/core";

// The editor needs the browser (it is built on a rich-text engine), so it loads there only.
const BroadcastEditor = dynamic(() => import("@/components/email-editor/BroadcastEditor"), {
  ssr: false,
  loading: () => <p className="text-sm text-slate-600 dark:text-slate-300">Loading the editor…</p>,
});

/** A layout staff saved, as the page loads it. */
export type SavedLayout = { id: string; name: string; description: string; content: Json };

type Props = {
  broadcast: { id: string; subject: string; preheader: string; content: Json; sentCount: number; compatCheck: CompatCheck | null; compatChecklist: ChecklistTick[] } | null;
  /** The Hub's address: where the built-in layouts' buttons lead and where their sample picture is served from. */
  appUrl: string;
  /** The team's own layouts. */
  savedLayouts: SavedLayout[];
  dailyCap: number;
};

const toPicker = (layout: SavedLayout): PickerLayout => ({ ...layout, content: layout.content as JSONContent, columns: 1, saved: true });
/** An empty email: one empty paragraph. */
const EMPTY_EMAIL: JSONContent = { type: "doc", content: [{ type: "container", content: [{ type: "paragraph" }] }] };

const FIELD = "mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900";
/** Keeps password managers from drawing their icon in plain text fields. */
const NO_AUTOFILL = { autoComplete: "off", "data-1p-ignore": true, "data-lpignore": "true", "data-form-type": "other" } as const;
const BUTTON = "inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";

export default function BroadcastCompose({ broadcast, appUrl, savedLayouts, dailyCap }: Props) {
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
  // The compatibility check (CompatibilityPanel): the saved result, how many times the writer changed the email, the real-inbox ticks.
  const [check, setCheck] = useState<CompatCheck | null>(broadcast?.compatCheck ?? null);
  const [changes, setChanges] = useState(0);
  const [ticks, setTicks] = useState<ChecklistTick[]>(broadcast?.compatChecklist ?? []);
  const [errors, setErrors] = useState(broadcast?.compatCheck?.errors ?? 0);
  const onErrors = useCallback((n: number) => setErrors(n), []);

  // Layouts: a new email starts by choosing one; "Layouts" later replaces the body of a draft, after asking when there is something to lose.
  const builtIn = useMemo<PickerLayout[]>(
    () => BUILT_IN_LAYOUTS.map((layout) => ({ id: layout.id, name: layout.name, description: layout.description, columns: layout.columns, content: layout.build({ appUrl }), saved: false })),
    [appUrl],
  );
  const [saved, setSaved] = useState<PickerLayout[]>(() => savedLayouts.map(toPicker));
  /** The document the editor opens with: the saved draft, or the layout chosen. Null while a new email is still choosing. */
  const [startContent, setStartContent] = useState<JSONContent | null>(broadcast ? (broadcast.content as JSONContent) : null);
  const [editorKey, setEditorKey] = useState(0);
  /** Anything typed since the editor opened or a layout went in. */
  const [edited, setEdited] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [replacing, setReplacing] = useState<PickerLayout | null>(null);
  const [savingLayout, setSavingLayout] = useState(false);
  const [renaming, setRenaming] = useState<PickerLayout | null>(null);

  const say = (kind: "ok" | "error", text: string) => setNotice({ kind, text });
  const parsedLimit = limit.trim() ? Math.max(1, Math.floor(Number(limit))) : undefined;

  /** Saves what is on screen and answers the saved email's id and its compatibility check, or says why it could not. */
  async function persist(allowSamplePictures = false): Promise<{ id: string; check: CompatCheck } | null> {
    if (startContent === null) {
      say("error", "Choose a layout to start from first.");
      return null;
    }
    if (!editor.current) {
      say("error", "The editor is still loading.");
      return null;
    }
    const rendered = await editor.current.render({ preheader, allowSamplePictures });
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
    setCheck(saved.check);
    // Keep the address in step so a reload opens this email.
    window.history.replaceState(null, "", `/admin/email?id=${saved.id}`);
    return saved;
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
      // A draft may still hold a layout's sample picture; a preview, a test and a send may not.
      const done = await persist(true);
      if (!done) return;
      say("ok", done.check.errors > 0 ? `Saved. ${done.check.errors} ${done.check.errors === 1 ? "problem" : "problems"} to fix before it can be sent to everyone: see "Check compatibility".` : "Saved.");
    });

  /** Puts a layout's document in the editor: a fresh editor, so nothing of the old body is left. */
  function applyLayout(layout: PickerLayout) {
    setStartContent(layout.content);
    setEditorKey((k) => k + 1);
    setEdited(false);
    setNotice(null);
    setPickerOpen(false);
    setReplacing(null);
  }

  /** Choosing a layout replaces the body, so it asks first when the draft has anything in it (saved, or typed since). */
  function chooseLayout(layout: PickerLayout) {
    const hasWork = startContent !== null && !(editor.current?.isEmpty() ?? false) && (id !== null || edited);
    if (hasWork) setReplacing(layout);
    else applyLayout(layout);
  }

  async function saveAsLayout(details: { name: string; description: string }): Promise<string | null> {
    const content = editor.current?.content();
    if (!content || editor.current?.isEmpty()) return "Write something in the email first.";
    const result = await saveEmailLayout({ ...details, content: content as Json });
    if ("error" in result) return result.error;
    setSaved((all) => [...all, { ...result.layout, content, columns: 1, saved: true }].sort((a, b) => a.name.localeCompare(b.name)));
    say("ok", `Saved the layout “${result.layout.name}”. It is under Layouts, next to the starter ones.`);
    return null;
  }

  async function renameLayout(layout: PickerLayout, details: { name: string; description: string }): Promise<string | null> {
    const result = await renameEmailLayout(layout.id, details);
    if ("error" in result) return result.error;
    setSaved((all) => all.map((l) => (l.id === layout.id ? { ...l, ...result.layout } : l)).sort((a, b) => a.name.localeCompare(b.name)));
    return null;
  }

  async function removeLayout(layout: PickerLayout) {
    const result = await deleteEmailLayout(layout.id);
    if ("error" in result) return say("error", result.error);
    setSaved((all) => all.filter((l) => l.id !== layout.id));
    say("ok", `Deleted the layout “${layout.name}”. Emails already written from it are not changed.`);
  }

  const showPreview = () =>
    run("preview", async () => {
      const savedId = (await persist())?.id;
      if (!savedId) return;
      const result = await previewBroadcast(savedId);
      if ("error" in result) return say("error", result.error);
      setPreview(result);
    });

  const sendTest = () =>
    run("test", async () => {
      const savedId = (await persist())?.id;
      if (!savedId) return;
      const result = await sendTestBroadcastToMe(savedId);
      if ("error" in result) return say("error", result.error);
      setCheck(result.check);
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
      const done = await persist();
      if (!done) return;
      // The save checked what was saved. Problems hold the real send back (the server checks again); a test still works.
      if (done.check.errors > 0) return say("error", `Fix the ${done.check.errors} ${done.check.errors === 1 ? "problem" : "problems"} listed under "Check compatibility" first. A test to yourself still works.`);
      const savedId = done.id;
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
          <input value={subject} onChange={(e) => {
              setSubject(e.target.value);
              setChanges((n) => n + 1);
            }} maxLength={200} className={FIELD} {...NO_AUTOFILL} />
        </label>
        <label className="block text-sm font-medium">
          Preview text
          <input value={preheader} onChange={(e) => {
              setPreheader(e.target.value);
              setChanges((n) => n + 1);
            }} maxLength={300} className={FIELD} {...NO_AUTOFILL} />
          <span className="mt-1 block text-xs font-normal text-slate-600 dark:text-slate-300">The line mail apps show beside the subject.</span>
        </label>
      </div>
      </div>

      {startContent === null ? (
        <section aria-label="Choose a layout" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">Start with a layout</h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Pick the one that is closest to what you want to say. Every word is a placeholder to write over.</p>
          </div>
          <LayoutPicker builtIn={builtIn} saved={saved} onChoose={chooseLayout} onRename={setRenaming} onDelete={removeLayout} />
          <button type="button" className="text-sm font-medium underline" onClick={() => applyLayout({ id: "empty", name: "Empty email", description: "", content: EMPTY_EMAIL, columns: 1, saved: false })}>
            Or start with an empty email
          </button>
        </section>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={BUTTON} onClick={() => setPickerOpen(true)}>
              <Icon name="layout" /> Layouts
            </button>
            <LifecycleButton action="saveAsLayout" withIcon disabled={busy !== null} onRun={() => setSavingLayout(true)} className={BUTTON} noun="email" />
          </div>
          <BroadcastEditor key={editorKey} initialContent={startContent} onChange={() => { setEdited(true); setNotice(null); setChanges((n) => n + 1); }} handleRef={editor} />
          <CompatibilityPanel editor={editor} subject={subject} preheader={preheader} changes={changes} saved={check} broadcastId={id} ticks={ticks} onTicks={setTicks} onErrors={onErrors} />
        </>
      )}

      <Modal isOpen={pickerOpen} onClose={() => setPickerOpen(false)} title="Layouts" maxWidth="5xl">
        <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">Choosing one replaces what is in the email now. The subject and the preview text stay.</p>
        <LayoutPicker builtIn={builtIn} saved={saved} onChoose={chooseLayout} onRename={setRenaming} onDelete={removeLayout} />
      </Modal>
      <ConfirmDialog
        open={replacing !== null}
        onClose={() => setReplacing(null)}
        onConfirm={() => {
          if (replacing) applyLayout(replacing);
        }}
        title="Replace the email?"
        body={<>The words and blocks in the email now are replaced by the layout “{replacing?.name}”. This can&rsquo;t be undone, but a draft you saved earlier keeps what you saved until you save again.</>}
        confirmLabel="Use this layout"
        tone="danger"
      />
      <LayoutDetailsDialog
        open={savingLayout}
        onClose={() => setSavingLayout(false)}
        title="Save as layout"
        submitLabel="Save layout"
        initial={{ name: "", description: "" }}
        hint="Keeps the words and blocks of this email, and nothing else: not the subject, not who it is sent to. Anyone who writes email can start from it."
        onSubmit={saveAsLayout}
      />
      <LayoutDetailsDialog
        open={renaming !== null}
        onClose={() => setRenaming(null)}
        title="Rename layout"
        submitLabel="Rename"
        initial={{ name: renaming?.name ?? "", description: renaming?.description ?? "" }}
        onSubmit={(details) => (renaming ? renameLayout(renaming, details) : Promise.resolve(null))}
      />

      {startContent !== null && (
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
      )}

      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "text-sm text-red-700 dark:text-red-400" : "text-sm text-green-800 dark:text-green-400"}>
          {notice.text}
        </p>
      )}

      {preview && <PreviewFrame subject={preview.subject} html={preview.html} />}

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
        <button type="button" className={`${BUTTON} mt-4 border-plum-600 bg-plum-600 text-white hover:bg-plum-700 dark:hover:bg-plum-700`} disabled={busy !== null || errors > 0} onClick={askToSend}>
          <Icon name="send" /> Send to former members…
        </button>
        {errors > 0 && (
          <p className="mt-2 text-sm text-red-700 dark:text-red-400">
            Fix the {errors === 1 ? "problem" : `${errors} problems`} listed under &ldquo;Check compatibility&rdquo; to send this to everyone. A test to yourself still works.
          </p>
        )}
      </section>

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={confirmSend}
        title={`Send this email to ${audience?.batchSize ?? 0} people?`}
        body={
          <>
            This emails {audience?.batchSize ?? 0} former members now. It can&rsquo;t be undone. If some are left over, running it again sends only to those who have not got it yet.
            {untickedLabels(ticks).length > 0 && (
              <span className="mt-2 block">Not looked at in a real inbox yet: {untickedLabels(ticks).join("; ")}. This does not stop the send.</span>
            )}
          </>
        }
        confirmLabel="Send email"
        requireText={String(audience?.batchSize ?? 0)}
      />
    </div>
  );
}
