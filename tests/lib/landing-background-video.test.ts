import { describe, expect, it } from "vitest";
import { backgroundVideoSrc, muxPlaybackId } from "@/lib/landing/background-video";
import { checkLandingPage } from "@/lib/landing/a11y";
import { cleanGeneratedBlocks, systemPrompt } from "@/lib/landing/ai";
import { BLOCK_DEFAULTS } from "@/components/landing/config";
import { MUX_BACKGROUND_RENDITION, MUX_STREAM_URL } from "@/lib/config";
import { normalizeLandingData } from "@/lib/landing/data";
import { pruneToKnownBlocks } from "@/lib/landing/json-transfer";

const ID = "AbCd1234EfGh5678";

describe("muxPlaybackId and backgroundVideoSrc", () => {
  it("accept a playback id, trimmed, and build the address from it alone", () => {
    expect(muxPlaybackId(`  ${ID} `)).toBe(ID);
    expect(backgroundVideoSrc(ID)).toBe(`${MUX_STREAM_URL}/${ID}/${MUX_BACKGROUND_RENDITION}`);
  });

  it("refuse anything that is not letters and digits of a sensible length", () => {
    for (const bad of [undefined, null, 5, "", "short", "has space 12345678", "a/b/c/d/e/f/g/h", "https://stream.mux.com/x.mp4", "..%2f..%2fetc12", "a".repeat(101)]) {
      expect(muxPlaybackId(bad)).toBeNull();
      expect(backgroundVideoSrc(bad)).toBeNull();
    }
  });
});

describe("the background video as a Section prop", () => {
  const page = (props: Record<string, unknown>) => ({ content: [{ type: "Heading", props: { id: "t", text: "Title", level: "h1" } }, { type: "Section", props: { id: "s", content: [], ...props } }], root: {} });
  const messages = (props: Record<string, unknown>) => checkLandingPage(page(props)).map((i) => `${i.severity}: ${i.message}`);

  it("is kept when a page is imported from JSON, with the other settings the builder has", () => {
    const pruned = pruneToKnownBlocks(normalizeLandingData(page({ backgroundVideoPlaybackId: ID, backgroundImageAssetId: "media_AAAAAAAAAAA1", overlay: "dark", madeUpSetting: 1 })));
    const props = (pruned.data.content[1] as { props: Record<string, unknown> }).props;
    expect(props.backgroundVideoPlaybackId).toBe(ID);
    expect(props.madeUpSetting).toBeUndefined();
    expect(pruned.droppedProps).toBe(1);
  });

  it("warns about text over a clip with no shade, and about a clip with no picture to show meanwhile", () => {
    expect(messages({ backgroundVideoPlaybackId: ID, backgroundImageAssetId: "media_a", overlay: "none" }).join(" ")).toContain("no shade");
    expect(messages({ backgroundVideoPlaybackId: ID, overlay: "dark" }).join(" ")).toContain("no picture");
    expect(messages({ backgroundVideoPlaybackId: ID, backgroundImageAssetId: "media_a", overlay: "dark" }).filter((m) => m.includes("video"))).toEqual([]);
  });

  it("stops a value that is not a playback id, so the publish check catches a pasted address", () => {
    expect(messages({ backgroundVideoPlaybackId: "https://stream.mux.com/abc.mp4" }).join(" ")).toMatch(/error: The background video isn't a Mux playback id/);
  });

  it("is never offered to the AI builder, and a revision keeps the clip a section already has", () => {
    expect(systemPrompt()).not.toContain("backgroundVideoPlaybackId");
    expect(Object.keys(BLOCK_DEFAULTS.Section)).not.toContain("backgroundVideoPlaybackId");
    const current = [{ type: "Section", props: { id: "sec1", background: "cream", backgroundVideoPlaybackId: ID, content: [] } }];
    const invented = { blocks: [{ id: "sec1", type: "Section", props: { background: "plum", backgroundVideoPlaybackId: "InventedByTheModel1" } }, { type: "Section", props: { backgroundVideoPlaybackId: "InventedByTheModel2" } }] };
    const [kept, fresh] = (cleanGeneratedBlocks(invented, current) as { content: { props: Record<string, unknown> }[] }).content;
    expect(kept.props.backgroundVideoPlaybackId).toBe(ID);
    expect(kept.props.background).toBe("plum");
    expect(fresh.props.backgroundVideoPlaybackId).toBeUndefined();
  });
});
