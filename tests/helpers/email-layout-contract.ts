import { beforeEach, describe, expect, it } from "vitest";
import type { EmailLayoutInput, EmailLayoutRepository } from "@/lib/data/email-layouts";

export type EmailLayoutContractContext = {
  repo: () => EmailLayoutRepository;
  /** A staff user that exists (the foreign key into the accounts). */
  userId: string;
  /** A string no other run used. */
  unique: (label: string) => string;
};

const DOCUMENT = { type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] }] };
const input = (name: string): EmailLayoutInput => ({ name, description: "Our usual note", content: DOCUMENT });

/** Behavior every `EmailLayoutRepository` must have; run against the in-memory twin (unit) and Supabase (db). */
export function defineEmailLayoutContract(name: string, setup: () => EmailLayoutContractContext) {
  describe(`${name} (EmailLayoutRepository contract)`, () => {
    let ctx: EmailLayoutContractContext;
    beforeEach(() => {
      ctx = setup();
    });

    it("saves a layout and reads it back with its document exactly as it was saved (the round trip)", async () => {
      const label = ctx.unique("Spring");
      const saved = await ctx.repo().create(input(label), ctx.userId);
      expect(saved.id).toMatch(/^blay_/);
      expect(saved).toMatchObject({ name: label, description: "Our usual note", content: DOCUMENT });
      const listed = (await ctx.repo().list()).find((l) => l.id === saved.id);
      expect(listed).toEqual(saved);
    });

    it("lists layouts by name, ignoring case, with their documents", async () => {
      const prefix = ctx.unique("Order");
      const b = await ctx.repo().create(input(`${prefix} b second`), ctx.userId);
      const a = await ctx.repo().create(input(`${prefix} A first`), ctx.userId);
      const c = await ctx.repo().create(input(`${prefix} c third`), ctx.userId);
      const ours = (await ctx.repo().list()).filter((l) => l.name.startsWith(prefix)).map((l) => l.id);
      expect(ours).toEqual([a.id, b.id, c.id]);
    });

    it("renames and re-describes a layout without touching its document, and says when there is no such layout", async () => {
      const saved = await ctx.repo().create(input(ctx.unique("Before")), ctx.userId);
      const renamed = await ctx.repo().updateDetails(saved.id, { name: ctx.unique("After"), description: "" });
      expect(renamed).toMatchObject({ id: saved.id, description: "", content: DOCUMENT });
      expect(renamed!.name).toMatch(/^After/);
      expect(renamed!.updatedAt >= saved.updatedAt).toBe(true);
      expect(await ctx.repo().updateDetails("blay_doesnotexist", { name: "x", description: "" })).toBeNull();
    });

    it("deletes a layout once, and says false the second time", async () => {
      const saved = await ctx.repo().create(input(ctx.unique("Gone")), ctx.userId);
      expect(await ctx.repo().remove(saved.id)).toBe(true);
      expect((await ctx.repo().list()).some((l) => l.id === saved.id)).toBe(false);
      expect(await ctx.repo().remove(saved.id)).toBe(false);
    });
  });
}
