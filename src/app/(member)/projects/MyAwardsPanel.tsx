"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AwardFormModal from "@/components/awards/AwardFormModal";
import { deleteAward, setAwardVisibility, type MyAwardRow } from "@/app/(member)/awards/actions";
import VisibilityControl from "@/components/writing/VisibilityControl";
import { describeAwardLevel } from "@/lib/award-visibility";
import type { Visibility } from "@/lib/writing-visibility";
import type { MyBookRow } from "@/app/(member)/bookshelf/actions";

interface MyAwardsPanelProps {
  initialAwards: MyAwardRow[];
  myBooks: MyBookRow[];
}

function formatDate(dateOnly: string): string {
  return new Date(`${dateOnly}T00:00:00`).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** Self-service "did you win something?" panel -- see docs/TODO.md "Awards & Competition
 * Tracking" Phase 1. Members share wins informally in #hedgie-classifieds today; this is the
 * first structured place to record one, mirroring MyBooksPanel's shape. */
export default function MyAwardsPanel({ initialAwards, myBooks }: MyAwardsPanelProps) {
  const router = useRouter();
  const [showAdd, setShowAdd] = useState(false);
  const [editingAward, setEditingAward] = useState<MyAwardRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [levels, setLevels] = useState<Record<string, Visibility>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  function handleSaved() {
    router.refresh();
  }

  /** One click on the control: shown at once, saved, and put back with the reason when it could not be saved. */
  async function changeLevel(award: MyAwardRow, next: Visibility) {
    setSavingId(award.id);
    setErrors((e) => ({ ...e, [award.id]: "" }));
    setLevels((l) => ({ ...l, [award.id]: next }));
    const result = await setAwardVisibility(award.id, next);
    setSavingId(null);
    if ("error" in result) {
      setLevels((l) => ({ ...l, [award.id]: award.visibility }));
      setErrors((e) => ({ ...e, [award.id]: result.error }));
      return;
    }
    router.refresh();
  }

  async function handleDelete(award: MyAwardRow) {
    if (!confirm(`Remove "${award.awardName}" from your awards?`)) return;
    setDeletingId(award.id);
    const result = await deleteAward(award.id);
    setDeletingId(null);
    if ("error" in result) {
      alert(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <div className="bg-white dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800 p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-slate-600 dark:text-slate-400 uppercase tracking-wide">
          My Awards
        </h2>
        <button data-track="project-awards-add-an-award"
          type="button"
          onClick={() => setShowAdd(true)}
          className="px-3 py-1.5 bg-plum-600 hover:bg-plum-700 text-white rounded-lg text-sm font-medium"
        >
          + Add an award
        </button>
      </div>

      {initialAwards.length === 0 ? (
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Won something? A contest, a competition, an anthology feature — let us know so we can celebrate it.
        </p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {initialAwards.map((award) => (
            <li key={award.id} className="py-3 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                  🏆 {award.awardName}
                  {award.category && <span className="font-normal text-slate-600 dark:text-slate-400"> — {award.category}</span>}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">
                  for &ldquo;{award.workTitle}&rdquo; · {formatDate(award.awardDate)}
                </p>
                {errors[award.id] && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{errors[award.id]}</p>}
              </div>
              <div className="flex items-center gap-3 flex-shrink-0">
                <VisibilityControl
                  visibility={levels[award.id] ?? award.visibility}
                  onChange={(next) => changeLevel(award, next)}
                  disabled={savingId === award.id}
                  noun="award"
                  describe={describeAwardLevel}
                  withText
                  className="text-xs text-slate-700 dark:text-slate-300"
                />
                <button data-track="project-awards-edit"
                  type="button"
                  onClick={() => setEditingAward(award)}
                  className="text-xs text-plum-600 dark:text-plum-400 hover:underline"
                >
                  Edit
                </button>
                <button data-track="project-awards-remove"
                  type="button"
                  onClick={() => handleDelete(award)}
                  disabled={deletingId === award.id}
                  className="text-xs text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                >
                  {deletingId === award.id ? "Removing..." : "Remove"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <AwardFormModal isOpen={showAdd} onClose={() => setShowAdd(false)} onSaved={handleSaved} myBooks={myBooks} />
      {editingAward && (
        <AwardFormModal
          isOpen={true}
          onClose={() => setEditingAward(null)}
          onSaved={handleSaved}
          award={editingAward}
          myBooks={myBooks}
        />
      )}
    </div>
  );
}
