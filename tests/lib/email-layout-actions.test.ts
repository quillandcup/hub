import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { createInMemoryRepos } from "@/lib/data/repos";

const auth = vi.hoisted(() => ({ result: null as unknown }));
let dataset: InMemoryDataset;

vi.mock("@/lib/admin-auth", () => ({ requireActionPermission: vi.fn(async () => auth.result) }));
vi.mock("@/lib/analytics/server", () => ({ withAction: async (_action: string, run: () => Promise<unknown>) => run() }));
vi.mock("@/lib/data/repos", async () => ({
  ...(await vi.importActual<typeof import("@/lib/data/repos")>("@/lib/data/repos")),
  createRepos: () => createInMemoryRepos(dataset),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { deleteEmailLayout, renameEmailLayout, saveEmailLayout } from "@/app/(admin)/admin/email/layout-actions";
import { requireActionPermission } from "@/lib/admin-auth";

const STAFF = { ok: true, user: { id: "user-staff", email: "staff@example.com" }, supabase: {}, role: "conversion_specialist" };
const DOCUMENT = { type: "doc", content: [{ type: "container", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }] }] };
const FIELDS = { name: "  Our offer  ", description: "  For the spring  ", content: DOCUMENT };

beforeEach(() => {
  auth.result = STAFF;
  vi.mocked(requireActionPermission).mockClear();
  dataset = new InMemoryDataset();
});

describe("every layout action needs email.send, the permission for writing an email", () => {
  it.each([
    ["saveEmailLayout", () => saveEmailLayout(FIELDS)],
    ["renameEmailLayout", () => renameEmailLayout("blay_AAAAAAAAAAA1", { name: "New", description: "" })],
    ["deleteEmailLayout", () => deleteEmailLayout("blay_AAAAAAAAAAA1")],
  ])("%s refuses a person without it, and changes nothing", async (_name, call) => {
    const saved = await saveEmailLayout(FIELDS);
    if ("error" in saved) throw new Error(saved.error);
    const before = JSON.stringify(dataset.emailLayouts);
    auth.result = { ok: false, error: "Not authorized" };
    vi.mocked(requireActionPermission).mockClear();
    expect(await call()).toEqual({ error: "Not authorized" });
    expect(requireActionPermission).toHaveBeenCalledWith("email.send");
    expect(JSON.stringify(dataset.emailLayouts)).toBe(before);
  });
});

describe("saving a layout", () => {
  it("keeps the document, the trimmed name and description, and who saved it", async () => {
    const result = await saveEmailLayout(FIELDS);
    expect(result).toEqual({ layout: { id: expect.stringMatching(/^blay_/), name: "Our offer", description: "For the spring" } });
    expect(dataset.emailLayouts).toHaveLength(1);
    expect(dataset.emailLayouts[0]).toMatchObject({ name: "Our offer", description: "For the spring", content: DOCUMENT, created_by: "user-staff" });
  });

  it("stores the document only: nothing about a subject, an audience or a recipient comes with it", async () => {
    // Extra fields a caller might send are not part of what the action keeps.
    await saveEmailLayout({ ...FIELDS, subject: "Secret subject", html: "<p>x</p>", recipients: ["a@example.com"] } as never);
    expect(Object.keys(dataset.emailLayouts[0]).sort()).toEqual(["content", "created_at", "created_by", "description", "id", "name", "updated_at"]);
    expect(JSON.stringify(dataset.emailLayouts[0])).not.toMatch(/Secret subject|a@example\.com/);
  });

  it.each([
    ["a blank name", { ...FIELDS, name: "   " }, "Give the layout a name."],
    ["a name over 80 characters", { ...FIELDS, name: "x".repeat(81) }, "The name can be at most 80 characters."],
    ["a description over 200 characters", { ...FIELDS, description: "x".repeat(201) }, "The description can be at most 200 characters."],
    ["no document", { ...FIELDS, content: null as never }, "The email has no content to save."],
    ["something that is not an editor document", { ...FIELDS, content: { type: "paragraph" } }, "The email has no content to save."],
    ["a list instead of a document", { ...FIELDS, content: [] as never }, "The email has no content to save."],
    ["a document that is too long", { ...FIELDS, content: { type: "doc", content: [{ type: "text", text: "x".repeat(400_001) }] } }, "The email is too long to save as a layout."],
    ["a script", { ...FIELDS, content: { type: "doc", content: [{ type: "text", text: "<script>alert(1)</script>" }] } }, "The email contains something that is not allowed."],
  ])("refuses %s, and saves nothing", async (_label, fields, error) => {
    expect(await saveEmailLayout(fields)).toEqual({ error });
    expect(dataset.emailLayouts).toHaveLength(0);
  });

  it("says so when the database fails, without the database's message", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    dataset = new Proxy(dataset, { get: (target, prop, receiver) => (prop === "emailLayouts" ? null : Reflect.get(target, prop, receiver)) });
    expect(await saveEmailLayout(FIELDS)).toEqual({ error: "Saving the layout failed. Try again." });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("renaming a layout", () => {
  it("changes the name and description and leaves the document alone", async () => {
    const saved = await saveEmailLayout(FIELDS);
    if ("error" in saved) throw new Error(saved.error);
    const result = await renameEmailLayout(saved.layout.id, { name: " Spring offer ", description: "" });
    expect(result).toEqual({ layout: { id: saved.layout.id, name: "Spring offer", description: "" } });
    expect(dataset.emailLayouts[0]).toMatchObject({ name: "Spring offer", description: "", content: DOCUMENT });
  });

  it("refuses a blank name, and says when the layout is gone", async () => {
    const saved = await saveEmailLayout(FIELDS);
    if ("error" in saved) throw new Error(saved.error);
    expect(await renameEmailLayout(saved.layout.id, { name: " ", description: "" })).toEqual({ error: "Give the layout a name." });
    expect(await renameEmailLayout("blay_gone", { name: "x", description: "" })).toEqual({ error: "That layout no longer exists." });
    expect(dataset.emailLayouts[0].name).toBe("Our offer");
  });
});

describe("deleting a layout", () => {
  it("removes it, and says when it is already gone", async () => {
    const saved = await saveEmailLayout(FIELDS);
    if ("error" in saved) throw new Error(saved.error);
    expect(await deleteEmailLayout(saved.layout.id)).toEqual({ ok: true });
    expect(dataset.emailLayouts).toHaveLength(0);
    expect(await deleteEmailLayout(saved.layout.id)).toEqual({ error: "That layout no longer exists." });
  });
});
