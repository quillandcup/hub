import { beforeEach, describe, expect, it, vi } from "vitest";

// The course half of the Kajabi sync stores who holds each offer BEFORE it rebuilds access, and a holders problem
// never fails the sync nor takes away the access already derived.

const calls: string[] = [];
const state = { holdersError: null as string | null };
vi.mock("@/lib/courses/import", () => ({
  importKajabiCourses: async () => {
    calls.push("import");
    return { courses: [{ id: "kc-1", title: "A Course" }] };
  },
}));
vi.mock("@/lib/courses/process", () => ({
  processCourses: async () => {
    calls.push("process");
    return { courses: [{ slug: "a-course", access: { members: 2, removed: 0 } }] };
  },
}));
vi.mock("@/lib/courses/offer-holders", () => ({
  importOfferHolders: async (_repos: unknown, _kajabi: unknown, options: { dryRun: boolean }) => {
    calls.push(`holders:${options.dryRun ? "dry" : "store"}`);
    if (state.holdersError) throw new Error(state.holdersError);
    return { dryRun: options.dryRun, offers: [], courses: [], totals: { offers: 1, failedOffers: 0, added: 3, restored: 0, revoked: 0 } };
  },
}));

import { syncKajabiCourses } from "@/lib/courses/sync";

const repos = { courses: { courses: async () => [] } } as never;
const kajabi = { fetchAllCourses: async () => [], fetchCourse: async () => ({}), fetchOfferHolders: async () => [] } as never;

beforeEach(() => {
  calls.length = 0;
  state.holdersError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("syncKajabiCourses and the offer holders", () => {
  it("stores the holders after the structure and before access is refreshed", async () => {
    const result = await syncKajabiCourses(repos, kajabi);
    expect(calls).toEqual(["import", "holders:store", "process"]);
    expect(result.offerHolders?.totals.added).toBe(3);
    expect(result.error).toBeUndefined();
    expect(result.offerHoldersError).toBeUndefined();
  });

  it("reports a holders failure in the result and still refreshes the courses", async () => {
    state.holdersError = "Kajabi API error (503)";
    const result = await syncKajabiCourses(repos, kajabi);
    expect(calls).toEqual(["import", "holders:store", "process"]);
    expect(result.offerHoldersError).toBe("Kajabi API error (503)");
    expect(result.error).toBeUndefined();
    expect(result.processed).toHaveLength(1);
  });
});
