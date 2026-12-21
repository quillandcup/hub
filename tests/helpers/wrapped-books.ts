import sharp from "sharp";
import { InMemoryBookRepository } from "@/lib/data/books";
import { InMemoryDataset } from "@/lib/data/in-memory";
import { InMemoryMediaRepository } from "@/lib/data/media";
import type { ShareBookSources } from "@/lib/wrapped-share-books";

/** A made-up cover: a plain coloured rectangle at the shelf size with a few invented letters. Never a real cover. */
export async function fakeCover(color: string, letters = "FAKE", format: "webp" | "png" = "webp"): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="290" height="430"><rect x="14" y="14" width="262" height="402" fill="none" stroke="#ffffff" stroke-width="4"/><text x="145" y="230" font-size="52" font-family="sans-serif" font-weight="bold" fill="#ffffff" text-anchor="middle">${letters}</text></svg>`;
  const base = sharp({ create: { width: 290, height: 430, channels: 3, background: color } }).composite([{ input: Buffer.from(svg) }]);
  return format === "png" ? base.png().toBuffer() : base.webp({ quality: 85 }).toBuffer();
}

/** How a fake storage answers for one cover: its bytes and type, a missing file, or a read that never finishes. */
type FakeFile = { bytes: Uint8Array; type: string } | "missing" | "hang";

const MEMBER = "mbr_AAAAAAAAAAA1";

export interface FakeBook {
  id: string;
  title: string;
  visibility?: "private" | "community" | "public";
  deleted?: boolean;
  /** The file the book's cover image has in storage; none means the book has no library image. */
  file?: FakeFile;
}

/** Real in-memory repositories and a fake storage, shaped like what `shareBooks` reads through, for tests that need books and covers without a database. */
export async function wrappedBookSources(books: FakeBook[]): Promise<ShareBookSources & { assetIds: Map<string, string>; reads: string[] }> {
  const data = new InMemoryDataset({ members: [{ id: MEMBER, name: "Ada Example", displayName: "Ada E." }] });
  const media = new InMemoryMediaRepository(data);
  const files = new Map<string, FakeFile>();
  const assetIds = new Map<string, string>();
  const reads: string[] = [];
  for (const book of books) {
    let assetId: string | null = null;
    if (book.file) {
      const asset = await media.add({ storage_path: `originals/${book.id}.png`, mime_type: "image/png", width: 290, height: 430, bytes: 1000, sha256: book.id, title: "fake" });
      assetId = asset.id;
      files.set(asset.id, book.file);
      assetIds.set(book.id, asset.id);
    }
    data.memberBooks.push({ id: book.id, member_id: MEMBER, title: book.title, published_date: "2026-03-05", cover_asset_id: assetId, visibility: book.visibility ?? "public", deleted_at: book.deleted ? "2026-04-01T00:00:00Z" : null });
  }
  const storage = {
    from: () => ({
      download: async (path: string) => {
        reads.push(path);
        const id = [...files.keys()].find((assetId) => path.includes(assetId));
        const file = id ? files.get(id) : undefined;
        if (file === "hang") return new Promise<never>(() => {});
        if (!file || file === "missing") return { data: null, error: { message: "Object not found" } };
        return { data: new Blob([file.bytes as BlobPart], { type: file.type }), error: null };
      },
      upload: async () => ({ error: null }),
    }),
  } as unknown as ShareBookSources["storage"];
  return { books: new InMemoryBookRepository(data), media, storage, assetIds, reads };
}
