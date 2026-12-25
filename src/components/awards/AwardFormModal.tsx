"use client";

import { useId, useState } from "react";
import Modal from "@/components/Modal";
import { addAward, updateAward, type AwardInput, type MyAwardRow } from "@/app/(member)/awards/actions";
import type { MyBookRow } from "@/app/(member)/bookshelf/actions";
import Kbd from "@/components/Kbd";
import VisibilityControl from "@/components/writing/VisibilityControl";
import { AWARD_LEVEL_LINES, describeAwardLevel } from "@/lib/award-visibility";
import type { Visibility } from "@/lib/writing-visibility";

interface AwardFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved: () => void;
  /** Present for edit, absent for add. */
  award?: MyAwardRow;
  /** The member's own books, offered as an optional link to the piece that won. */
  myBooks: MyBookRow[];
}

export default function AwardFormModal({ isOpen, onClose, onSaved, award, myBooks }: AwardFormModalProps) {
  const baseId = useId();
  const [awardName, setAwardName] = useState(award?.awardName ?? "");
  const [category, setCategory] = useState(award?.category ?? "");
  const [workTitle, setWorkTitle] = useState(award?.workTitle ?? "");
  const [bookId, setBookId] = useState(award?.bookId ?? "");
  const [awardDate, setAwardDate] = useState(award?.awardDate ?? "");
  const [url, setUrl] = useState(award?.url ?? "");
  const [notes, setNotes] = useState(award?.notes ?? "");
  // A new award starts public, like a book: the member is saying it may be shared.
  const [visibility, setVisibility] = useState<Visibility>(award?.visibility ?? "public");
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleBookChange(selectedId: string) {
    setBookId(selectedId);
    // Prefill the work title from the linked book unless the member already typed one.
    if (selectedId && !workTitle.trim()) {
      const book = myBooks.find((b) => b.id === selectedId);
      if (book) setWorkTitle(book.title);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const input: AwardInput = {
      awardName,
      category,
      workTitle,
      bookId: bookId || null,
      awardDate,
      url,
      notes,
      visibility,
    };

    setIsPending(true);
    const result = award ? await updateAward(award.id, input) : await addAward(input);
    setIsPending(false);

    if ("error" in result) {
      setError(result.error);
      return;
    }
    onSaved();
    onClose();
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={award ? "Edit Award" : "Add an Award"} maxWidth="sm">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor={`${baseId}-name`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Award / competition name *
          </label>
          <input
            id={`${baseId}-name`}
            type="text"
            value={awardName}
            onChange={(e) => setAwardName(e.target.value)}
            placeholder="IPPY Awards, Query Kombat, ..."
            autoFocus
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-category`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Category or placement (optional)
          </label>
          <input
            id={`${baseId}-category`}
            type="text"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Gold Medal — Romance, Grand Prize, Finalist, ..."
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        {myBooks.length > 0 && (
          <div>
            <label htmlFor={`${baseId}-book`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Link to one of your books (optional)
            </label>
            <select id={`${baseId}-book`} data-track="award-form-not-one-of-my-bookshelf"
              value={bookId}
              onChange={(e) => handleBookChange(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
            >
              <option value="">Not one of my Book Shelf books</option>
              {myBooks.map((book) => (
                <option key={book.id} value={book.id}>
                  {book.title}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor={`${baseId}-work`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            What won it *
          </label>
          <input
            id={`${baseId}-work`}
            type="text"
            value={workTitle}
            onChange={(e) => setWorkTitle(e.target.value)}
            placeholder="Title of the book, story, or manuscript"
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-date`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Date won *</label>
          <input
            id={`${baseId}-date`}
            type="date"
            value={awardDate}
            onChange={(e) => setAwardDate(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-url`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Link (optional)
          </label>
          <input
            id={`${baseId}-url`}
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://..."
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <label htmlFor={`${baseId}-notes`} className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Notes (optional)
          </label>
          <textarea id={`${baseId}-notes`}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="w-full px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 text-sm"
          />
        </div>

        <div>
          <p className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Who can see this award</p>
          <VisibilityControl
            visibility={visibility}
            onChange={setVisibility}
            noun="award"
            describe={describeAwardLevel}
            withText
            className="text-sm text-slate-700 dark:text-slate-300"
          />
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">{AWARD_LEVEL_LINES[visibility]}</p>
        </div>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button data-track="award-form-cancel"
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
          >
            Cancel
          </button>
          <button data-track="award-form-add-award"
            type="submit"
            disabled={isPending}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            className="inline-flex items-center gap-2 px-4 py-2 bg-plum-600 hover:bg-plum-700 disabled:bg-plum-400 text-white rounded-lg text-sm font-medium"
          >
            {isPending ? (award ? "Saving..." : "Adding...") : award ? "Save changes" : "Add award"}
            <Kbd keys={["mod", "enter"]} onAccent />
          </button>
        </div>
      </form>
    </Modal>
  );
}
