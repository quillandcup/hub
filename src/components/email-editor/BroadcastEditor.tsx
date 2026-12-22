"use client";

import { useCallback, useImperativeHandle, useMemo, useState, type MutableRefObject } from "react";
import { composeReactEmail } from "@react-email/editor/core";
import { useEditorImage } from "@react-email/editor/plugins";
import { BubbleMenu, defaultSlashCommands, SlashCommand, type SlashCommandItem } from "@react-email/editor/ui";
import { EditorProvider, useCurrentEditor } from "@tiptap/react";
import type { Content, Editor, JSONContent } from "@tiptap/core";
import Icon from "@/components/Icon";
import { broadcastExtensions, imagesMissingAlt } from "./extensions";
import "@react-email/editor/themes/default.css";
import "@react-email/editor/styles/bubble-menu.css";
import "@react-email/editor/styles/slash-command.css";

/**
 * The compose editor for broadcast emails, and the only file that knows which editor it is (docs/product/EMAIL_BROADCASTS.md,
 * "The editor"). The rest of the app sees `BroadcastEditorProps` and `BroadcastEditorHandle`: a document in, and `render()` out,
 * which gives the document, the email's HTML and its plain text. Swapping the editor (the free fallback is GrapesJS with its MJML
 * newsletter preset) means a new file with the same two types.
 *
 * Today: `@react-email/editor`. Type, and press `/` for a heading, a button, columns or an image. The email is rendered by the
 * editor's own `composeReactEmail` with `pretty: false` (the unformatted HTML and the plain text are what is sent).
 */

export type EditorOutput = {
  /** The editor's document, saved so the draft opens again. */
  json: JSONContent;
  /** The email's HTML (unformatted) and plain-text part. */
  html: string;
  text: string;
};

export type RenderResult = ({ ok: true } & EditorOutput) | { ok: false; error: string };

export type BroadcastEditorHandle = {
  /** Renders the email as it stands. `preheader` is the preview text mail apps show beside the subject. */
  render(options: { preheader: string }): Promise<RenderResult>;
};

export type BroadcastEditorProps = {
  /** The saved document (JSON) or starting HTML to open. */
  initialContent: Content;
  /** Called on every edit. */
  onChange: () => void;
  /** Filled with the handle once the editor is ready. */
  handleRef: MutableRefObject<BroadcastEditorHandle | null>;
};

/** Sends a picture to the public bucket (`/api/admin/email/images`) and answers its address. */
async function uploadPicture(file: File): Promise<{ url: string }> {
  const body = new FormData();
  body.append("file", file);
  const response = await fetch("/api/admin/email/images", { method: "POST", body });
  const data = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!response.ok || !data.url) throw new Error(data.error ?? "The picture could not be uploaded.");
  return { url: data.url };
}

export default function BroadcastEditor({ initialContent, onChange, handleRef }: BroadcastEditorProps) {
  const [imageOpen, setImageOpen] = useState(false);
  const imageExtension = useEditorImage({ uploadImage: uploadPicture });
  const extensions = useMemo(() => broadcastExtensions(imageExtension), [imageExtension]);

  const items = useMemo<SlashCommandItem[]>(
    () => [
      ...defaultSlashCommands,
      {
        title: "Image",
        description: "Upload a picture and describe it",
        searchTerms: ["picture", "photo", "img", "upload"],
        icon: <Icon name="image" className="h-4 w-4" />,
        category: "Media",
        command: ({ editor, range }) => {
          editor.chain().focus().deleteRange(range).run();
          setImageOpen(true);
        },
      },
    ],
    [],
  );

  return (
    <EditorProvider
      extensions={extensions}
      content={initialContent}
      immediatelyRender={false}
      onUpdate={onChange}
      editorContainerProps={{ className: "broadcast-editor min-h-72 rounded border border-slate-300 bg-white p-4 dark:border-slate-600" }}
    >
      <Bridge handleRef={handleRef} />
      <BubbleMenu hideWhenActiveNodes={["button", "horizontalRule"]} hideWhenActiveMarks={["link"]} />
      <BubbleMenu.LinkDefault />
      <BubbleMenu.ButtonDefault />
      <BubbleMenu.ImageDefault />
      <SlashCommand items={items} />
      <ImageForm open={imageOpen} onClose={() => setImageOpen(false)} />
    </EditorProvider>
  );
}

/** Hands the page a `render` that reads the editor as it is now. */
function Bridge({ handleRef }: { handleRef: MutableRefObject<BroadcastEditorHandle | null> }) {
  const { editor } = useCurrentEditor();
  useImperativeHandle(
    handleRef,
    () => ({
      async render({ preheader }) {
        if (!editor) return { ok: false, error: "The editor is still loading." };
        const json = editor.getJSON();
        const missing = imagesMissingAlt(json);
        if (missing > 0) return { ok: false, error: `Describe ${missing === 1 ? "the picture" : `each of the ${missing} pictures`}: click it and fill in what it shows.` };
        if (editor.isEmpty) return { ok: false, error: "Write something in the email first." };
        const { unformattedHtml, text } = await composeReactEmail({ editor, preview: preheader || undefined, pretty: false });
        return { ok: true, json, html: unformattedHtml, text };
      },
    }),
    [editor],
  );
  return null;
}

/** Picks a picture and asks what it shows (required), then uploads it and puts it in the email. */
function ImageForm({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { editor } = useCurrentEditor();
  const [file, setFile] = useState<File | null>(null);
  const [alt, setAlt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const insert = useCallback(async () => {
    if (!file) return setError("Choose a picture.");
    if (!alt.trim()) return setError("Say what the picture shows.");
    setBusy(true);
    setError(null);
    try {
      const { url } = await uploadPicture(file);
      (editor as Editor).chain().focus().setImage({ src: url, alt: alt.trim() }).run();
      setFile(null);
      setAlt("");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The picture could not be uploaded.");
    } finally {
      setBusy(false);
    }
  }, [alt, editor, file, onClose]);

  if (!open) return null;
  return (
    <div role="dialog" aria-label="Insert image" className="mt-3 rounded border border-slate-300 p-3 text-sm dark:border-slate-600">
      <label className="block">
        <span className="font-medium">Picture (JPEG, PNG or GIF, up to 5 MB)</span>
        <input type="file" accept="image/jpeg,image/png,image/gif" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block w-full" />
      </label>
      <label className="mt-2 block">
        <span className="font-medium">What the picture shows</span>
        <input value={alt} onChange={(e) => setAlt(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-600 dark:bg-slate-900" />
        <span className="text-xs text-slate-600 dark:text-slate-300">Read aloud to people who cannot see it, and shown where mail apps block pictures.</span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={insert} className="rounded bg-plum-600 px-3 py-1 font-medium text-white hover:bg-plum-700 disabled:opacity-50">
          {busy ? "Uploading…" : "Insert image"}
        </button>
        <button type="button" onClick={onClose} className="rounded border border-slate-300 px-3 py-1 dark:border-slate-600">
          Cancel
        </button>
      </div>
    </div>
  );
}
