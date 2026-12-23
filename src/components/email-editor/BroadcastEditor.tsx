"use client";

import { useCallback, useImperativeHandle, useMemo, useState, type MutableRefObject } from "react";
import { composeReactEmail } from "@react-email/editor/core";
import { useEditorImage } from "@react-email/editor/plugins";
import { BubbleMenu, bubbleMenuTriggers, SlashCommand, type TriggerFn } from "@react-email/editor/ui";
import { PluginKey } from "@tiptap/pm/state";
import { EditorContent, EditorContext, useCurrentEditor, useEditor } from "@tiptap/react";
import type { Content, Editor, JSONContent } from "@tiptap/core";
import { documentNonce } from "@/lib/csp-nonce";
import BroadcastToolbar, { broadcastSlashItems } from "./BroadcastToolbar";
import InspectorPanel from "./InspectorPanel";
import { broadcastExtensions, imagesMissingAlt } from "./extensions";
import { samplePicturesLeft } from "./layouts";
import "@react-email/editor/themes/default.css";
import "@react-email/editor/styles/bubble-menu.css";
import "@react-email/editor/styles/slash-command.css";
import "@react-email/editor/styles/inspector.css";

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
  /**
   * Renders the email as it stands. `preheader` is the preview text mail apps show beside the subject. A layout's sample picture
   * has to be replaced before the email is previewed, tested or sent; only a saved draft may still hold one (`allowSamplePictures`).
   */
  render(options: { preheader: string; allowSamplePictures?: boolean }): Promise<RenderResult>;
  /** The document as it stands, for saving it as a layout. Not rendered, so a picture without a description does not stop it. */
  content(): JSONContent | null;
  /** Nothing written yet. */
  isEmpty(): boolean;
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

const LINK_MENU = new PluginKey("broadcastLinkMenu");
const BUTTON_MENU = new PluginKey("broadcastButtonMenu");
const IMAGE_MENU = new PluginKey("broadcastImageMenu");

/**
 * A bubble menu that shows only while the person is working in the editor (the editor or the menu itself has focus). The editor
 * opens with the cursor at the end of the document, which is often inside the starter's button, so without this the button's
 * link menu floated over the text as soon as the page loaded.
 */
export function whenInEditor(trigger: TriggerFn): TriggerFn {
  return (params) => {
    const active = typeof document === "undefined" ? null : document.activeElement;
    const inMenu = !!active && !!active.closest("[data-re-bubble-menu]");
    return (params.view.hasFocus() || inMenu) && trigger(params);
  };
}

export default function BroadcastEditor({ initialContent, onChange, handleRef }: BroadcastEditorProps) {
  const [imageOpen, setImageOpen] = useState(false);
  const imageExtension = useEditorImage({ uploadImage: uploadPicture });
  const extensions = useMemo(() => broadcastExtensions(imageExtension), [imageExtension]);

  const items = useMemo(() => broadcastSlashItems(() => setImageOpen(true)), []);
  const editor = useEditor({
    extensions,
    content: initialContent,
    immediatelyRender: false,
    // Only a change to the words counts: a focus or a menu opening is a transaction too, and the compose page asks "was anything typed?".
    onUpdate: ({ transaction }) => {
      if (transaction.docChanged) onChange();
    },
    injectNonce: documentNonce(), // TipTap's own style tag needs the page's nonce (src/lib/csp-nonce.ts)
  });
  if (!editor) return null;

  return (
    <EditorContext.Provider value={{ editor }}>
      <BroadcastToolbar onInsertImage={() => setImageOpen(true)} />
      <div className="@container"><div className="flex flex-col gap-3 @columns:flex-row @columns:items-start">
        <div className="min-w-0 flex-1">
          <EditorContent editor={editor} className="broadcast-editor min-h-72 rounded-md border-2 border-slate-300 p-4 shadow-sm sm:p-6 dark:border-slate-500" />
          <ImageForm open={imageOpen} onClose={() => setImageOpen(false)} />
        </div>
        <InspectorPanel />
      </div>
      </div>
      <Bridge handleRef={handleRef} />
      <BubbleMenu hideWhenActiveNodes={["button", "horizontalRule"]} hideWhenActiveMarks={["link"]} />
      {/* The library's Link/Button/ImageDefault menus take no trigger, so these are the same parts with ours. */}
      <BubbleMenu pluginKey={LINK_MENU} trigger={whenInEditor(bubbleMenuTriggers.nodeWithoutSelection("link"))} placement="top">
        <BubbleMenu.LinkToolbar>
          <BubbleMenu.LinkEditLink />
          <BubbleMenu.LinkOpenLink />
          <BubbleMenu.LinkUnlink />
        </BubbleMenu.LinkToolbar>
        <BubbleMenu.LinkForm />
      </BubbleMenu>
      <BubbleMenu pluginKey={BUTTON_MENU} trigger={whenInEditor(bubbleMenuTriggers.node("button"))} placement="top">
        <BubbleMenu.ButtonToolbar>
          <BubbleMenu.ButtonEditLink />
          <BubbleMenu.ButtonUnlink />
        </BubbleMenu.ButtonToolbar>
        <BubbleMenu.ButtonForm />
      </BubbleMenu>
      <BubbleMenu pluginKey={IMAGE_MENU} trigger={whenInEditor(bubbleMenuTriggers.node("image"))} placement="top">
        <BubbleMenu.ImageToolbar>
          <BubbleMenu.ImageEditLink />
          <BubbleMenu.ImageUnlink />
        </BubbleMenu.ImageToolbar>
        <BubbleMenu.ImageForm />
      </BubbleMenu>
      <SlashCommand items={items} />
    </EditorContext.Provider>
  );
}

/** Hands the page a `render` that reads the editor as it is now. */
function Bridge({ handleRef }: { handleRef: MutableRefObject<BroadcastEditorHandle | null> }) {
  const { editor } = useCurrentEditor();
  useImperativeHandle(
    handleRef,
    () => ({
      content: () => (editor ? editor.getJSON() : null),
      isEmpty: () => !editor || editor.isEmpty,
      async render({ preheader, allowSamplePictures = false }) {
        if (!editor) return { ok: false, error: "The editor is still loading." };
        const json = editor.getJSON();
        const missing = imagesMissingAlt(json);
        if (missing > 0) return { ok: false, error: `Describe ${missing === 1 ? "the picture" : `each of the ${missing} pictures`}: click it and fill in what it shows.` };
        if (editor.isEmpty) return { ok: false, error: "Write something in the email first." };
        const samples = allowSamplePictures ? 0 : samplePicturesLeft(json);
        if (samples > 0) return { ok: false, error: `Replace the sample ${samples === 1 ? "picture" : `pictures (${samples})`} with your own: click it, delete it, and add a picture from the toolbar.` };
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
    <div role="dialog" aria-label="Insert image" className="mt-3 rounded border border-slate-300 p-3 text-sm">
      <label className="block">
        <span className="font-medium">Picture (JPEG, PNG or GIF, up to 5 MB)</span>
        <input type="file" accept="image/jpeg,image/png,image/gif" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="mt-1 block w-full" />
      </label>
      <label className="mt-2 block">
        <span className="font-medium">What the picture shows</span>
        <input value={alt} onChange={(e) => setAlt(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-2 py-1 bg-white" />
        <span className="text-xs text-slate-600">Read aloud to people who cannot see it, and shown where mail apps block pictures.</span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-red-700">
          {error}
        </p>
      )}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={insert} className="rounded bg-plum-600 px-3 py-1 font-medium text-white hover:bg-plum-700 disabled:opacity-50">
          {busy ? "Uploading…" : "Insert image"}
        </button>
        <button type="button" onClick={onClose} className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50">
          Cancel
        </button>
      </div>
    </div>
  );
}
