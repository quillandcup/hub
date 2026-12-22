import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { BROADCAST_IMAGE_BUCKET, MAX_BROADCAST_IMAGE_BYTES, storeBroadcastImage } from "@/lib/email-broadcast-images";

const picture = (format: "png" | "jpeg" | "gif" | "webp") =>
  sharp({ create: { width: 4, height: 3, channels: 3, background: "#ffffff" } })
    [format]()
    .toBuffer();

/** A stand-in for the parts of Supabase Storage the upload uses. */
function fakeStorage(uploadError: { message: string } | null = null) {
  const upload = vi.fn(async () => ({ data: null, error: uploadError }));
  const from = vi.fn((bucket: string) => ({
    upload,
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example.com/${bucket}/${path}` } }),
  }));
  return { storage: { from } as never, upload, from };
}

describe("storing a broadcast picture", () => {
  it.each(["png", "jpeg", "gif"] as const)("stores a %s in the public bucket, named by its bytes, and answers its public address and size", async (format) => {
    const { storage, upload, from } = fakeStorage();
    const bytes = await picture(format);
    const result = await storeBroadcastImage(storage, bytes);

    expect(result).toMatchObject({ ok: true, width: 4, height: 3 });
    expect(from).toHaveBeenCalledWith(BROADCAST_IMAGE_BUCKET);
    const [path, , options] = upload.mock.calls[0] as unknown as [string, Buffer, { contentType: string; upsert: boolean }];
    expect(path).toMatch(/^[0-9a-f]{64}\.(png|jpg|gif)$/);
    expect(options).toMatchObject({ contentType: `image/${format}`, upsert: false });
    expect(result.ok && result.url).toBe(`https://storage.example.com/${BROADCAST_IMAGE_BUCKET}/${path}`);
  });

  it("gives the same picture the same address, and treats an object that is already there as done", async () => {
    const bytes = await picture("png");
    const first = fakeStorage();
    const second = fakeStorage({ message: "The resource already exists" });
    const a = await storeBroadcastImage(first.storage, bytes);
    const b = await storeBroadcastImage(second.storage, bytes);
    expect(b).toEqual(a);
  });

  it("refuses WebP: Outlook for Windows cannot show it", async () => {
    const { storage, upload } = fakeStorage();
    const result = await storeBroadcastImage(storage, await picture("webp"));
    expect(result).toEqual({ ok: false, error: "Use a JPEG, PNG or GIF picture: some mail apps cannot show other kinds." });
    expect(upload).not.toHaveBeenCalled();
  });

  it("refuses what is not a picture, an empty file and one that is too large", async () => {
    const { storage, upload } = fakeStorage();
    expect((await storeBroadcastImage(storage, Buffer.from("<svg onload=alert(1)></svg>"))).ok).toBe(false);
    expect((await storeBroadcastImage(storage, Buffer.alloc(0))).ok).toBe(false);
    const tooBig = await storeBroadcastImage(storage, Buffer.alloc(MAX_BROADCAST_IMAGE_BYTES + 1));
    expect(tooBig).toMatchObject({ ok: false, error: expect.stringContaining("5 MB") });
    expect(upload).not.toHaveBeenCalled();
  });

  it("says the picture could not be saved when storage fails, without the storage message", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { storage } = fakeStorage({ message: "bucket exploded" });
    const result = await storeBroadcastImage(storage, await picture("png"));
    expect(result).toEqual({ ok: false, error: "The picture could not be saved. Try again." });
    error.mockRestore();
  });
});
