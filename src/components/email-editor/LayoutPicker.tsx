"use client";

import { useState, type FormEvent } from "react";
import type { JSONContent } from "@tiptap/core";
import Icon from "@/components/Icon";
import LifecycleButton from "@/components/LifecycleButton";
import Modal from "@/components/Modal";
import Tooltip from "@/components/Tooltip";
import LayoutPreview from "./LayoutPreview";

/**
 * The layout picker: the built-in starting points and the team's saved layouts, each with a small preview drawn from its own
 * document. Choosing one calls `onChoose`; what that does (start a new email, or replace the body of a draft after asking)
 * is the compose page's business. docs/product/EMAIL_BROADCASTS.md, "Layouts".
 */

export type PickerLayout = {
  /** Built-in ids are the registry's slugs; saved ones are the database ids (never shown). */
  id: string;
  name: string;
  description: string;
  content: JSONContent;
  /** More than one column: not yet checked in mail apps, and the picker says so. */
  columns: number;
  saved: boolean;
};

const CARD = "flex h-full flex-col gap-2 rounded-lg border border-slate-300 bg-white p-3 text-left dark:border-slate-600 dark:bg-slate-900";
const FIELD = "mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-900";
const PRIMARY = "rounded bg-plum-600 px-4 py-2 text-sm font-medium text-white hover:bg-plum-700 disabled:opacity-50";
const SECONDARY = "rounded border border-slate-300 px-4 py-2 text-sm font-medium hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800";
const ICON_BUTTON = "rounded p-1.5 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800";

type Props = {
  builtIn: PickerLayout[];
  saved: PickerLayout[];
  onChoose: (layout: PickerLayout) => void;
  onRename: (layout: PickerLayout) => void;
  /** Deletes a saved layout; the picker has already asked. */
  onDelete: (layout: PickerLayout) => void;
};

function Card({ layout, onChoose, onRename, onDelete }: { layout: PickerLayout } & Omit<Props, "builtIn" | "saved">) {
  return (
    <li className={CARD}>
      <LayoutPreview content={layout.content} />
      <div className="min-w-0 flex-1">
        <h3 className="text-sm font-semibold">{layout.name}</h3>
        {layout.description && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{layout.description}</p>}
        {layout.columns > 1 && <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">Not checked in mail apps yet</p>}
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => onChoose(layout)} aria-label={`Use this layout: ${layout.name}`} className={`${SECONDARY} flex-1 py-1.5`}>
          Use this layout
        </button>
        {layout.saved && (
          <>
            <Tooltip content="Rename">
              <button type="button" aria-label={`Rename ${layout.name}`} onClick={() => onRename(layout)} className={ICON_BUTTON}>
                <Icon name="rename" className="h-4 w-4" />
              </button>
            </Tooltip>
            <LifecycleButton action="delete" noun="layout" title={layout.name} variant="icon" onRun={() => onDelete(layout)} className={ICON_BUTTON} />
          </>
        )}
      </div>
    </li>
  );
}

export default function LayoutPicker({ builtIn, saved, onChoose, onRename, onDelete }: Props) {
  return (
    <div className="@container space-y-6">
      <section aria-label="Starter layouts">
        <h2 className="text-base font-semibold">Starter layouts</h2>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">One column reads the same in every mail app. Change any words, add or remove blocks, and send yourself a test before the real send.</p>
        <ul className="mt-3 grid gap-4 @pair:grid-cols-2 @cards:grid-cols-3">
          {builtIn.map((layout) => (
            <Card key={layout.id} layout={layout} onChoose={onChoose} onRename={onRename} onDelete={onDelete} />
          ))}
        </ul>
      </section>
      <section aria-label="Your team's layouts">
        <h2 className="text-base font-semibold">Your team&rsquo;s layouts</h2>
        {saved.length === 0 ? (
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">None yet. Write an email the way you like it, then press Save as layout to keep it here.</p>
        ) : (
          <ul className="mt-3 grid gap-4 @pair:grid-cols-2 @cards:grid-cols-3">
            {saved.map((layout) => (
              <Card key={layout.id} layout={layout} onChoose={onChoose} onRename={onRename} onDelete={onDelete} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/**
 * The name and one-line description of a layout, in a dialog: for saving the email as a layout and for renaming one. `onSubmit`
 * answers null when it worked or the reason it did not, which is shown in the dialog.
 */
export function LayoutDetailsDialog({
  open,
  onClose,
  title,
  submitLabel,
  initial,
  hint,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  submitLabel: string;
  initial: { name: string; description: string };
  hint?: string;
  onSubmit: (details: { name: string; description: string }) => Promise<string | null>;
}) {
  return (
    <Modal isOpen={open} onClose={onClose} title={title} maxWidth="md">
      {/* Mounted only while open, so every opening starts from `initial` with no earlier error. */}
      <DetailsForm key={`${initial.name}|${initial.description}`} onClose={onClose} submitLabel={submitLabel} initial={initial} hint={hint} onSubmit={onSubmit} />
    </Modal>
  );
}

function DetailsForm({ onClose, submitLabel, initial, hint, onSubmit }: Omit<Parameters<typeof LayoutDetailsDialog>[0], "open" | "title">) {
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const failure = await onSubmit({ name, description });
      if (failure) setError(failure);
      else onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {hint && <p className="text-sm text-slate-600 dark:text-slate-300">{hint}</p>}
      <label className="block text-sm font-medium">
        Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus autoComplete="off" data-1p-ignore data-lpignore="true" className={FIELD} />
      </label>
      <label className="block text-sm font-medium">
        What it is for (optional)
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} autoComplete="off" data-1p-ignore data-lpignore="true" className={FIELD} />
      </label>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-400">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={busy || !name.trim()} className={PRIMARY}>
          {busy ? "Saving…" : submitLabel}
        </button>
        <button type="button" onClick={onClose} className={SECONDARY}>
          Cancel
        </button>
      </div>
    </form>
  );
}
