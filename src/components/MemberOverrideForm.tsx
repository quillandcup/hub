"use client";

import { useState } from "react";

export interface MemberOverrideFields {
  id: string;
  override_type: "gift" | "special" | "direct_stripe";
  reason: string;
  notes: string | null;
  starts_at: string;
  expires_at: string | null;
}

interface MemberOverrideFormProps {
  memberId: string;
  memberName?: string;
  existing?: MemberOverrideFields | null;
  // Pre-fills a fresh (non-`existing`) form — e.g. the reconciliation page
  // suggesting 'direct_stripe' + a reason when it detects an active Stripe
  // subscription with no matching Kajabi purchase, so staff can review and
  // confirm in one click instead of typing the same explanation each time.
  suggestedType?: "gift" | "special" | "direct_stripe";
  suggestedReason?: string;
  onSaved: () => void;
  onCancel: () => void;
}

// Shared create/edit form for member_status_overrides (gift/special/direct_stripe).
// Hiatus has its own dedicated table and UI (MemberTimelinePanel, on the
// member detail page) — it's common enough to deserve first-class tracking
// rather than living in this generic exceptions bucket.
// Used both by /admin/member-overrides (after its own email lookup resolves
// a memberId) and the Subscriptions tab of /admin/hygiene/reconciliation (which already knows the member).
// POSTs/PATCHes the same /api/member-overrides endpoints either way.
export default function MemberOverrideForm({
  memberId,
  memberName,
  existing,
  suggestedType,
  suggestedReason,
  onSaved,
  onCancel,
}: MemberOverrideFormProps) {
  const [formData, setFormData] = useState({
    override_type: existing?.override_type ?? suggestedType ?? ("gift" as "gift" | "special" | "direct_stripe"),
    reason: existing?.reason ?? suggestedReason ?? "",
    notes: existing?.notes ?? "",
    // Defaults to today for a new override (matching the DB's `starts_at
    // DEFAULT CURRENT_DATE`), but this is often wrong — an override is usually
    // backdated to when the underlying arrangement actually began (e.g. a
    // member's first off-Kajabi Stripe payment), not to whenever staff got
    // around to recording it. Always show the field so staff consciously
    // confirm or correct it instead of silently inheriting "today".
    starts_at: existing?.starts_at ? existing.starts_at.split("T")[0] : new Date().toISOString().split("T")[0],
    expires_at: existing?.expires_at ? existing.expires_at.split("T")[0] : "",
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);

    try {
      const payload = {
        member_id: memberId,
        override_type: formData.override_type,
        reason: formData.reason,
        notes: formData.notes || null,
        starts_at: formData.starts_at,
        expires_at: formData.expires_at || null,
      };

      const response = existing
        ? await fetch(`/api/member-overrides/${existing.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/member-overrides", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to save override");

      onSaved();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {memberName && (
        <p className="text-sm text-gray-600 dark:text-gray-400">
          For <span className="font-medium text-gray-900 dark:text-gray-100">{memberName}</span>
        </p>
      )}

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}

      <div>
        <label className="block text-sm font-medium mb-1 dark:text-gray-200">Override Type</label>
        <select
          value={formData.override_type}
          onChange={(e) =>
            setFormData({ ...formData, override_type: e.target.value as "gift" | "special" | "direct_stripe" })
          }
          className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 rounded"
          required
        >
          <option value="gift">Gift (hosting, compensation)</option>
          <option value="direct_stripe">Direct Stripe (pays outside Kajabi sync)</option>
          <option value="special">Special Case</option>
        </select>
      </div>

      <div>
        <label className="block text-sm font-medium mb-1 dark:text-gray-200">Reason</label>
        <input
          type="text"
          value={formData.reason}
          onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
          className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 rounded"
          placeholder="e.g., free month for hosting the fall 2026 virtual retreat"
          required
        />
      </div>

      <div>
        <label className="block text-sm font-medium mb-1 dark:text-gray-200">Notes (optional)</label>
        <textarea
          value={formData.notes}
          onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
          className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 rounded"
          rows={2}
          placeholder="Additional context or details"
        />
      </div>

      <div>
        <label className="block text-sm font-medium mb-1 dark:text-gray-200">Starts At</label>
        <input
          type="date"
          value={formData.starts_at}
          onChange={(e) => setFormData({ ...formData, starts_at: e.target.value })}
          className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 rounded"
          required
        />
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          When the arrangement actually began — e.g. their first off-Kajabi payment date, not today&apos;s date.
        </p>
      </div>

      <div>
        <label className="block text-sm font-medium mb-1 dark:text-gray-200">Expires At (optional)</label>
        <input
          type="date"
          value={formData.expires_at}
          onChange={(e) => setFormData({ ...formData, expires_at: e.target.value })}
          className="w-full px-3 py-2 border border-gray-300 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 rounded"
        />
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">Leave blank for no expiration</p>
      </div>

      <div className="flex gap-2">
        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 bg-plum-600 text-white rounded hover:bg-plum-700 disabled:opacity-50"
        >
          {saving ? "Saving..." : existing ? "Update Override" : "Create Override"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="px-4 py-2 bg-gray-300 dark:bg-slate-700 text-gray-800 dark:text-gray-200 rounded hover:bg-gray-400 dark:hover:bg-slate-600"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
