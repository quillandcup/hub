import { fetchAllRows } from "@/lib/supabase/paginate";
import type { Json } from "./database.types";
import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { compareText, must } from "./query";

/** An email layout staff saved to start new marketing emails from: the editor's document and a name, nothing about who it is sent to. */
export type EmailLayout = {
  id: string;
  name: string;
  /** One line about what it is for (may be empty). */
  description: string;
  /** The editor's own document (the same shape as a broadcast's `content`). */
  content: Json;
  createdAt: string;
  updatedAt: string;
};

export type EmailLayoutInput = Pick<EmailLayout, "name" | "description" | "content">;
export type EmailLayoutDetails = Pick<EmailLayout, "name" | "description">;

/**
 * The team's own layouts for marketing emails (docs/product/EMAIL_BROADCASTS.md, "Layouts"); the built-in ones are code
 * (`src/components/email-editor/layouts.ts`). Methods throw `new Error(<database message>)`.
 */
export interface EmailLayoutRepository {
  /** Every saved layout by name, with its document (the picker draws a preview from it). Paginated. */
  list(): Promise<EmailLayout[]>;
  create(input: EmailLayoutInput, userId: string): Promise<EmailLayout>;
  /** Renames, and changes the one-line description; null when there is no such layout. The document never changes. */
  updateDetails(id: string, details: EmailLayoutDetails): Promise<EmailLayout | null>;
  /** Deletes the layout; false when there was none. Emails already written from it are not touched. */
  remove(id: string): Promise<boolean>;
}

const COLUMNS = "id, name, description, content, created_at, updated_at";

const toLayout = (r: Row<"email_layouts">): EmailLayout => ({
  id: r.id,
  name: r.name,
  description: r.description,
  content: r.content,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const byName = (a: EmailLayout, b: EmailLayout) => compareText(a.name.toLowerCase(), b.name.toLowerCase()) || compareText(a.id, b.id);

export class SupabaseEmailLayoutRepository implements EmailLayoutRepository {
  constructor(private readonly db: Db) {}

  async list() {
    const rows = await fetchAllRows((from, to) => this.db.from("email_layouts").select(COLUMNS).order("id").range(from, to));
    return rows.map((r) => toLayout(r as Row<"email_layouts">)).sort(byName);
  }

  async create(input: EmailLayoutInput, userId: string) {
    const row = must(await this.db.from("email_layouts").insert({ ...input, created_by: userId }).select(COLUMNS).single());
    return toLayout(row as Row<"email_layouts">);
  }

  async updateDetails(id: string, details: EmailLayoutDetails) {
    const row = must(await this.db.from("email_layouts").update({ ...details, updated_at: new Date().toISOString() }).eq("id", id).select(COLUMNS).maybeSingle());
    return row ? toLayout(row as Row<"email_layouts">) : null;
  }

  async remove(id: string) {
    const rows = must(await this.db.from("email_layouts").delete().eq("id", id).select("id"));
    return (rows ?? []).length > 0;
  }
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryEmailLayoutRepository implements EmailLayoutRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async list() {
    return this.data.emailLayouts.map(toLayout).sort(byName);
  }

  async create(input: EmailLayoutInput, userId: string) {
    const now = new Date().toISOString();
    const row: Row<"email_layouts"> = {
      id: `blay_${String(this.data.emailLayouts.length + 1).padStart(12, "A")}`,
      ...input,
      created_by: userId,
      created_at: now,
      updated_at: now,
    };
    this.data.emailLayouts.push(row);
    return toLayout(row);
  }

  async updateDetails(id: string, details: EmailLayoutDetails) {
    const row = this.data.emailLayouts.find((r) => r.id === id);
    if (!row) return null;
    Object.assign(row, details, { updated_at: new Date().toISOString() });
    return toLayout(row);
  }

  async remove(id: string) {
    const index = this.data.emailLayouts.findIndex((r) => r.id === id);
    if (index < 0) return false;
    this.data.emailLayouts.splice(index, 1);
    return true;
  }
}
