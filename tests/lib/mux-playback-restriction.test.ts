import { afterEach, describe, expect, it, vi } from "vitest";
import type Mux from "@mux/ts";
import { playbackRestrictionId, signPlaybackTokens } from "@/lib/mux";
import { restrictionEnvAdvice, restrictionEnvLine } from "@/lib/mux-config";

const fakeMux = () => {
  const signPlaybackId = vi.fn(async (_id: string, config: { type: string | string[] }) =>
    Array.isArray(config.type)
      ? { "playback-token": "plain-video", "thumbnail-token": "thumb", "storyboard-token": "board" }
      : "restricted-video",
  );
  return { mux: { jwt: { signPlaybackId } } as unknown as Mux, signPlaybackId };
};

describe("signPlaybackTokens with a restriction", () => {
  it("is exactly the old behavior without a restriction id", async () => {
    const { mux, signPlaybackId } = fakeMux();
    expect(await signPlaybackTokens(mux, "pb-1")).toEqual({ playback: "plain-video", poster: "thumb", storyboard: "board" });
    expect(signPlaybackId).toHaveBeenCalledTimes(1);
    expect(signPlaybackId).toHaveBeenCalledWith("pb-1", { type: ["video", "thumbnail", "storyboard"], expiration: "1h" });
  });

  it("puts the claim on the video token only; poster and storyboard are unchanged", async () => {
    const { mux, signPlaybackId } = fakeMux();
    const tokens = await signPlaybackTokens(mux, "pb-1", "2h", "res-1");
    expect(tokens).toEqual({ playback: "restricted-video", poster: "thumb", storyboard: "board" });
    expect(signPlaybackId).toHaveBeenCalledWith("pb-1", { type: ["video", "thumbnail", "storyboard"], expiration: "2h" });
    expect(signPlaybackId).toHaveBeenCalledWith("pb-1", { type: "video", expiration: "2h", params: { playback_restriction_id: "res-1" } });
  });
});

describe("playbackRestrictionId", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("reads the env var, trimmed", () => {
    vi.stubEnv("MUX_PLAYBACK_RESTRICTION_ID", "  res-1 ");
    expect(playbackRestrictionId()).toBe("res-1");
  });
  it("is null (enforcement off) when unset or blank, never a fallback", () => {
    vi.stubEnv("MUX_PLAYBACK_RESTRICTION_ID", "");
    expect(playbackRestrictionId()).toBeNull();
    vi.stubEnv("MUX_PLAYBACK_RESTRICTION_ID", "   ");
    expect(playbackRestrictionId()).toBeNull();
  });
});

describe("restrictionEnvAdvice", () => {
  it("prints the line to add when unset", () => {
    expect(restrictionEnvLine("res-1")).toBe("MUX_PLAYBACK_RESTRICTION_ID=res-1");
    expect(restrictionEnvAdvice("res-1", undefined)).toContain("add this line to the env file: MUX_PLAYBACK_RESTRICTION_ID=res-1");
    expect(restrictionEnvAdvice("res-1", " ")).toContain("MUX_PLAYBACK_RESTRICTION_ID=res-1");
  });
  it("says nothing more when it matches, and warns when it differs", () => {
    expect(restrictionEnvAdvice("res-1", "res-1")).toBeNull();
    expect(restrictionEnvAdvice("res-1", "other")).toContain("not the live restriction's id");
  });
});
