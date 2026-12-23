"use server";

import { revalidatePath } from "next/cache";
import { requireActionPermission, type ActionAuth } from "@/lib/admin-auth";
import { withAction } from "@/lib/analytics/server";
import type { Json } from "@/lib/data/database.types";
import type { EmailLayout, EmailLayoutDetails } from "@/lib/data/email-layouts";
import { createRepos } from "@/lib/data/repos";

/**
 * Staff actions for the team's own email layouts (docs/product/EMAIL_BROADCASTS.md, "Layouts"). They use the same permission as
 * writing an email, `email.send`, and the person's own client, so row-level security and the Activity Log entry are theirs. A layout
 * holds the editor's document and a name; it never holds who an email goes to or a subject.
 */

const MAX_NAME = 80;
const MAX_DESCRIPTION = 200;
const MAX_CONTENT_BYTES = 400_000;

// Usage analytics: each action records whether it worked (src/lib/analytics/server.ts).
type Failure = { error: string };
type Auth = Extract<ActionAuth, { ok: true }>;

export type LayoutFields = {
  name: string;
  description: string;
  /** The editor's document. */
  content: Json;
};

function validateDetails(details: EmailLayoutDetails): EmailLayoutDetails | Failure {
  const name = (details.name ?? "").trim();
  const description = (details.description ?? "").trim();
  if (!name) return { error: "Give the layout a name." };
  if (name.length > MAX_NAME) return { error: `The name can be at most ${MAX_NAME} characters.` };
  if (description.length > MAX_DESCRIPTION) return { error: `The description can be at most ${MAX_DESCRIPTION} characters.` };
  return { name, description };
}

function validate(fields: LayoutFields): LayoutFields | Failure {
  const details = validateDetails(fields);
  if ("error" in details) return details;
  const content = fields.content;
  if (!content || typeof content !== "object" || Array.isArray(content) || (content as { type?: unknown }).type !== "doc") return { error: "The email has no content to save." };
  const serialized = JSON.stringify(content);
  if (serialized.length > MAX_CONTENT_BYTES) return { error: "The email is too long to save as a layout." };
  // The editor never writes scripts; refuse any that arrive some other way.
  if (/<script|javascript:/i.test(serialized)) return { error: "The email contains something that is not allowed." };
  return { ...details, content };
}

type Saved = { layout: Pick<EmailLayout, "id" | "name" | "description"> };
const summary = ({ id, name, description }: EmailLayout): Saved => ({ layout: { id, name, description } });

/** Saves the email on screen as a layout for the next ones. */
export async function saveEmailLayout(fields: LayoutFields): Promise<Saved | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("email_layout_saved", () => saveImpl(auth, fields));
}

async function saveImpl(auth: Auth, fields: LayoutFields): Promise<Saved | Failure> {
  const input = validate(fields);
  if ("error" in input) return input;
  try {
    const created = await createRepos(auth.supabase).emailLayouts.create(input, auth.user.id);
    revalidatePath("/admin/email");
    return summary(created);
  } catch (error) {
    console.error("[email-layout] Saving failed", error);
    return { error: "Saving the layout failed. Try again." };
  }
}

/** Renames a saved layout, or changes its one-line description. The document stays as it was. */
export async function renameEmailLayout(id: string, details: EmailLayoutDetails): Promise<Saved | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("email_layout_renamed", () => renameImpl(auth, id, details));
}

async function renameImpl(auth: Auth, id: string, details: EmailLayoutDetails): Promise<Saved | Failure> {
  const valid = validateDetails(details);
  if ("error" in valid) return valid;
  try {
    const saved = await createRepos(auth.supabase).emailLayouts.updateDetails(id, valid);
    if (!saved) return { error: "That layout no longer exists." };
    revalidatePath("/admin/email");
    return summary(saved);
  } catch (error) {
    console.error("[email-layout] Renaming failed", error);
    return { error: "Renaming the layout failed. Try again." };
  }
}

/** Deletes a saved layout. Emails already written from it keep their words. */
export async function deleteEmailLayout(id: string): Promise<{ ok: true } | Failure> {
  const auth = await requireActionPermission("email.send");
  if (!auth.ok) return { error: auth.error };
  return withAction("email_layout_deleted", () => deleteImpl(auth, id));
}

async function deleteImpl(auth: Auth, id: string): Promise<{ ok: true } | Failure> {
  try {
    const removed = await createRepos(auth.supabase).emailLayouts.remove(id);
    if (!removed) return { error: "That layout no longer exists." };
    revalidatePath("/admin/email");
    return { ok: true };
  } catch (error) {
    console.error("[email-layout] Deleting failed", error);
    return { error: "Deleting the layout failed. Try again." };
  }
}
