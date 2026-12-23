import type { Db, Row } from "./db";
import type { InMemoryDataset } from "./in-memory";
import { must } from "./query";

/** The Mux asset the Kajabi page import made for one Wistia media. */
export type LandingVideoImport = {
  wistiaId: string;
  muxAssetId: string;
  /** The PUBLIC playback id: the one thing a page keeps. */
  muxPlaybackId: string;
  durationSeconds: number | null;
  kajabiVideoId: string | null;
};

export type NewLandingVideoImport = LandingVideoImport & { createdBy: string | null };

/**
 * Which Mux asset the Kajabi page import made for each Wistia media (`landing_video_imports`, docs/product/LANDING_PAGES.md,
 * "Importing from Kajabi", "Videos"), so a re-import, or another page showing the same clip, reuses it instead of paying for a
 * second asset. Service role only; one row per media. Methods throw `new Error(<database message>)`.
 */
export interface LandingVideoImportRepository {
  /** The asset made for this Wistia media, or null. */
  byWistiaId(wistiaId: string): Promise<LandingVideoImport | null>;
  /**
   * Remembers the asset made for a media. When another import recorded the same media first (two imports at once), nothing is overwritten
   * and the row that is there is returned, so the caller can tell its own asset is the spare one.
   */
  record(input: NewLandingVideoImport): Promise<LandingVideoImport>;
}

const COLUMNS = "wistia_id, mux_asset_id, mux_playback_id, duration_seconds, kajabi_video_id";

const toImport = (r: Pick<Row<"landing_video_imports">, "wistia_id" | "mux_asset_id" | "mux_playback_id" | "duration_seconds" | "kajabi_video_id">): LandingVideoImport => ({
  wistiaId: r.wistia_id,
  muxAssetId: r.mux_asset_id,
  muxPlaybackId: r.mux_playback_id,
  durationSeconds: r.duration_seconds === null ? null : Number(r.duration_seconds),
  kajabiVideoId: r.kajabi_video_id,
});

export class SupabaseLandingVideoImportRepository implements LandingVideoImportRepository {
  constructor(private readonly db: Db) {}

  async byWistiaId(wistiaId: string) {
    const row = must(await this.db.from("landing_video_imports").select(COLUMNS).eq("wistia_id", wistiaId).maybeSingle());
    return row ? toImport(row) : null;
  }

  async record(input: NewLandingVideoImport) {
    const { error } = await this.db.from("landing_video_imports").upsert(
      { wistia_id: input.wistiaId, mux_asset_id: input.muxAssetId, mux_playback_id: input.muxPlaybackId, duration_seconds: input.durationSeconds, kajabi_video_id: input.kajabiVideoId, created_by: input.createdBy },
      { onConflict: "wistia_id", ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
    const row = await this.byWistiaId(input.wistiaId);
    if (!row) throw new Error("The clip was not recorded");
    return row;
  }
}

/** In-memory twin over an `InMemoryDataset`. */
export class InMemoryLandingVideoImportRepository implements LandingVideoImportRepository {
  constructor(private readonly data: InMemoryDataset) {}

  async byWistiaId(wistiaId: string) {
    const row = this.data.landingVideoImports.find((r) => r.wistia_id === wistiaId);
    return row ? toImport(row) : null;
  }

  async record(input: NewLandingVideoImport) {
    const existing = await this.byWistiaId(input.wistiaId);
    if (existing) return existing;
    this.data.landingVideoImports.push({
      id: `clip_${String(this.data.landingVideoImports.length + 1).padStart(12, "A")}`,
      wistia_id: input.wistiaId,
      mux_asset_id: input.muxAssetId,
      mux_playback_id: input.muxPlaybackId,
      duration_seconds: input.durationSeconds,
      kajabi_video_id: input.kajabiVideoId,
      created_by: input.createdBy,
      created_at: new Date().toISOString(),
    });
    return (await this.byWistiaId(input.wistiaId))!;
  }
}
