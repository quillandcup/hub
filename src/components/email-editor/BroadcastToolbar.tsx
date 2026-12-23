"use client";

import { useRef, useState, type ReactNode } from "react";
import { defaultSlashCommands, isAtMaxColumnsDepth, type SlashCommandItem } from "@react-email/editor/ui";
import { useCurrentEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import Icon, { type IconName } from "@/components/Icon";
import Tooltip from "@/components/Tooltip";

/**
 * The toolbar above the email canvas. Everything the `/` menu can insert is also here, as a visible control, so nothing is reachable
 * only by typing a slash: each control that mirrors a slash command carries `data-block="<the command's title>"`, and the
 * tests fail when a slash command has no control (`tests/components/BroadcastToolbar.test.tsx`). The commands themselves are the
 * slash menu's own (`runBlockCommand`), so a block inserted from here is exactly the one the slash menu makes.
 */

/** The title of the picture command, which the app adds to the library's list (`broadcastSlashItems`). */
export const IMAGE_BLOCK = "Image";

/** The slash menu's list: the library's commands plus a picture, which asks what it shows first. */
export function broadcastSlashItems(openImage: () => void): SlashCommandItem[] {
  return [
    ...defaultSlashCommands,
    {
      title: IMAGE_BLOCK,
      description: "Upload a picture and describe it",
      searchTerms: ["picture", "photo", "img", "upload"],
      icon: <Icon name="image" className="h-4 w-4" />,
      category: "Media",
      command: ({ editor, range }) => {
        editor.chain().focus().deleteRange(range).run();
        openImage();
      },
    },
  ];
}

/** Runs one of the library's slash commands at the cursor, as if it had been chosen from the `/` menu with nothing typed. */
export function runBlockCommand(editor: Editor, title: string) {
  const item = defaultSlashCommands.find((candidate) => candidate.title === title);
  if (!item) return;
  const { from } = editor.state.selection;
  item.command({ editor, range: { from, to: from } });
}

/** The text styles, by the slash command that makes each (the library calls level 1, 2 and 3 Title, Subtitle and Heading). */
const TEXT_STYLES = [
  { title: "Text", label: "Paragraph" },
  { title: "Title", label: "Title (H1)" },
  { title: "Subtitle", label: "Subtitle (H2)" },
  { title: "Heading", label: "Heading (H3)" },
] as const;

/** Blocks that go in from the Layout menu. The columns are not offered inside columns that nest as deep as they may. */
const LAYOUT = [
  { title: "Section", label: "Section" },
  { title: "2 columns", label: "2 columns" },
  { title: "3 columns", label: "3 columns" },
  { title: "4 columns", label: "4 columns" },
] as const;

const BTN =
  "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded px-2 text-sm text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum-600 disabled:cursor-not-allowed disabled:opacity-40 aria-pressed:bg-plum-100 aria-pressed:text-plum-900 dark:text-slate-200 dark:hover:bg-slate-800 dark:aria-pressed:bg-plum-900 dark:aria-pressed:text-plum-100";
const SELECT =
  "h-8 rounded border border-slate-300 bg-white px-2 text-sm text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-plum-600 disabled:opacity-40 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-0.5 border-slate-200 pr-2 sm:border-r sm:last:border-r-0 dark:border-slate-700">
      {children}
    </div>
  );
}

/** An icon button with its hint. The editor keeps its selection: pressing the button must not take focus from the text. */
function Tool({ icon, label, onClick, pressed, disabled, block, text }: { icon: IconName; label: string; onClick: () => void; pressed?: boolean; disabled?: boolean; block?: string; text?: string }) {
  return (
    <Tooltip content={label}>
      <button type="button" aria-label={label} aria-pressed={pressed} disabled={disabled} data-block={block} onMouseDown={(e) => e.preventDefault()} onClick={onClick} className={BTN}>
        <Icon name={icon} />
        {text && <span className="text-xs font-medium">{text}</span>}
      </button>
    </Tooltip>
  );
}

/** The block that holds the cursor and takes the alignment: the paragraph or heading around the text (the side panel's rule). */
function alignedBlock(editor: Editor) {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.isBlock) return { node };
  }
  return null;
}

/** What the toolbar needs to know about the selection, read again on every change. */
function useToolbarState(editor: Editor | null) {
  return useEditorState({
    editor,
    selector: ({ editor: e }) => {
      if (!e) return null;
      const heading = e.getAttributes("heading").level as number | undefined;
      const alignment = alignedBlock(e)?.node.attrs.alignment as string | undefined;
      return {
        canUndo: e.can().undo(),
        canRedo: e.can().redo(),
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        link: e.isActive("link"),
        hasSelection: !e.state.selection.empty,
        bulletList: e.isActive("bulletList"),
        numberedList: e.isActive("orderedList"),
        quote: e.isActive("blockquote"),
        codeBlock: e.isActive("codeBlock"),
        textStyle: heading === 1 ? "Title" : heading === 2 ? "Subtitle" : heading === 3 ? "Heading" : "Text",
        alignment: alignment ?? "left",
        columnsFull: isAtMaxColumnsDepth(e),
      };
    },
  });
}

/** Link addresses staff may type: web and mail links only (never `javascript:`); a bare domain gets `https://`. */
export function normalizeLinkAddress(input: string): string | null {
  const value = input.trim();
  if (!value) return null;
  if (/^(https?:\/\/|mailto:)\S+$/i.test(value)) return value;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  return /^[^\s/]+\.[^\s/]+\S*$/.test(value) ? `https://${value}` : null;
}

export default function BroadcastToolbar({ onInsertImage }: { onInsertImage: () => void }) {
  const { editor } = useCurrentEditor();
  const state = useToolbarState(editor);
  const [linkOpen, setLinkOpen] = useState(false);
  const [address, setAddress] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  /** The text the link goes on, kept while the address is typed (the editor loses its selection when the field takes focus). */
  const linkRange = useRef<{ from: number; to: number } | null>(null);

  if (!editor || !state) return null;
  const chain = () => editor.chain().focus();

  function setAlignment(alignment: "left" | "center" | "right") {
    const block = alignedBlock(editor!);
    if (block) chain().updateAttributes(block.node.type.name, { alignment }).run();
  }

  function openLink() {
    if (!editor) return;
    const { from, to } = editor.state.selection;
    linkRange.current = { from, to };
    setAddress(String(editor.getAttributes("link").href ?? ""));
    setLinkError(null);
    setLinkOpen(true);
  }

  function applyLink() {
    const href = normalizeLinkAddress(address);
    if (!href) return setLinkError("Type a web address (https://...) or an email link (mailto:...).");
    const range = linkRange.current;
    const selected = range ? chain().setTextSelection(range) : chain();
    selected.extendMarkRange("link").setLink({ href }).run();
    setLinkOpen(false);
  }

  /** Marks and the styles the side panel sets (color, size, spacing) come off the selected text; the structure stays. */
  function clearFormatting() {
    chain()
      .unsetAllMarks()
      .command(({ tr, state: s, dispatch }) => {
        if (!dispatch) return true;
        const { from, to } = s.selection;
        s.doc.nodesBetween(from, to, (node, pos) => {
          if (node.isTextblock && (node.attrs.style || node.attrs.alignment)) tr.setNodeMarkup(pos, null, { ...node.attrs, style: null, alignment: null });
        });
        return true;
      })
      .run();
  }

  return (
    <div className="mb-2">
      <div role="toolbar" aria-label="Email formatting" className="flex flex-wrap items-center gap-y-1 rounded-md border border-slate-300 bg-white p-1 dark:border-slate-600 dark:bg-slate-900">
        <Group label="History">
          <Tool icon="undo" label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()} />
          <Tool icon="redo" label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()} />
        </Group>

        <Group label="Text style">
          <select
            aria-label="Text style"
            className={SELECT}
            value={state.textStyle}
            onChange={(e) => runBlockCommand(editor, e.target.value)}
          >
            {TEXT_STYLES.map((style) => (
              <option key={style.title} value={style.title} data-block={style.title}>
                {style.label}
              </option>
            ))}
          </select>
        </Group>

        <Group label="Character formatting">
          <Tool icon="bold" label="Bold" pressed={state.bold} onClick={() => chain().toggleBold().run()} />
          <Tool icon="italic" label="Italic" pressed={state.italic} onClick={() => chain().toggleItalic().run()} />
          <Tool icon="underline" label="Underline" pressed={state.underline} onClick={() => chain().toggleUnderline().run()} />
          <Tool icon="strike" label="Strikethrough" pressed={state.strike} onClick={() => chain().toggleStrike().run()} />
          <Tool
            icon="link"
            label={state.link ? "Edit link" : "Add link (select text first)"}
            pressed={state.link}
            disabled={!state.hasSelection && !state.link}
            onClick={openLink}
          />
          <Tool icon="clearFormatting" label="Clear formatting" onClick={clearFormatting} />
        </Group>

        <Group label="Paragraph">
          <Tool icon="bulletList" label="Bullet list" block="Bullet list" pressed={state.bulletList} onClick={() => runBlockCommand(editor, "Bullet list")} />
          <Tool icon="numberedList" label="Numbered list" block="Numbered list" pressed={state.numberedList} onClick={() => runBlockCommand(editor, "Numbered list")} />
          <Tool icon="quote" label="Quote" block="Quote" pressed={state.quote} onClick={() => runBlockCommand(editor, "Quote")} />
          <Tool icon="code" label="Code block" block="Code block" pressed={state.codeBlock} onClick={() => runBlockCommand(editor, "Code block")} />
          <Tool icon="alignLeft" label="Align left" pressed={state.alignment === "left"} onClick={() => setAlignment("left")} />
          <Tool icon="alignCenter" label="Align center" pressed={state.alignment === "center"} onClick={() => setAlignment("center")} />
          <Tool icon="alignRight" label="Align right" pressed={state.alignment === "right"} onClick={() => setAlignment("right")} />
        </Group>

        <Group label="Insert">
          <Tool icon="button" label="Add button" block="Button" text="Button" onClick={() => runBlockCommand(editor, "Button")} />
          <Tool icon="image" label="Add image" block={IMAGE_BLOCK} text="Image" onClick={onInsertImage} />
          <Tool icon="divider" label="Add divider" block="Divider" text="Divider" onClick={() => runBlockCommand(editor, "Divider")} />
          <Tooltip content="Sections and columns">
            <span className="inline-flex items-center gap-1 pl-1">
              <Icon name="columns" className="h-4 w-4 text-slate-600 dark:text-slate-300" />
              <select
                aria-label="Add a section or columns"
                className={SELECT}
                value=""
                onChange={(e) => {
                  if (e.target.value) runBlockCommand(editor, e.target.value);
                }}
              >
                <option value="">Layout…</option>
                {LAYOUT.map((item) => (
                  <option key={item.title} value={item.title} data-block={item.title} disabled={state.columnsFull && item.title.includes("column")}>
                    {item.label}
                  </option>
                ))}
              </select>
            </span>
          </Tooltip>
        </Group>
      </div>

      {linkOpen && (
        <form
          aria-label="Link address"
          className="mt-2 flex flex-wrap items-center gap-2 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            applyLink();
          }}
        >
          <label className="flex items-center gap-2">
            <span className="font-medium">Link to</span>
            <input autoFocus value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://" className="w-64 max-w-full rounded border border-slate-300 bg-white px-2 py-1 text-slate-900 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100" />
          </label>
          <button type="submit" className="rounded bg-plum-600 px-3 py-1 font-medium text-white hover:bg-plum-700">
            Apply link
          </button>
          {state.link && (
            <button
              type="button"
              className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800"
              onClick={() => {
                (linkRange.current ? chain().setTextSelection(linkRange.current) : chain()).extendMarkRange("link").unsetLink().run();
                setLinkOpen(false);
              }}
            >
              Remove link
            </button>
          )}
          <button type="button" className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800" onClick={() => setLinkOpen(false)}>
            Cancel
          </button>
          {linkError && (
            <p role="alert" className="w-full text-red-700 dark:text-red-400">
              {linkError}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
