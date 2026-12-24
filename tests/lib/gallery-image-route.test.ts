import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireApiPermission } = vi.hoisted(() => ({ requireApiPermission: vi.fn() }));
vi.mock("@/lib/supabase/api-auth", () => ({ requireApiPermission }));

import { GET } from "@/app/(admin-bare)/admin/gallery/image/[name]/route";
import { PENNED_PICTURE_SAMPLES, PLACEHOLDER_IMAGES, pennedPictureName, pennedPortraitName } from "@/lib/gallery/link-preview-images";

const ask = (name: string) => GET(new NextRequest(`http://localhost/admin/gallery/image/${name}`), { params: Promise.resolve({ name }) });

beforeEach(() => requireApiPermission.mockReset().mockResolvedValue({ user: { id: "u" }, forbidden: false }));

describe("GET /admin/gallery/image/[name]", () => {
  it("asks for the gallery's permission", async () => {
    await ask("social-wide");
    expect(requireApiPermission).toHaveBeenCalledWith(expect.anything(), "gallery.read");
  });

  it("is 401 without a session and 403 without the permission, and draws nothing", async () => {
    requireApiPermission.mockResolvedValueOnce({ user: null, forbidden: true });
    expect((await ask("social-wide")).status).toBe(401);
    requireApiPermission.mockResolvedValueOnce({ user: { id: "u" }, forbidden: true });
    const forbidden = await ask("social-wide");
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get("cache-control")).toBe("no-store");
  });

  it("is 404 for a name the gallery does not draw", async () => {
    expect((await ask("nothing")).status).toBe(404);
    expect((await ask("penned-nothing")).status).toBe(404);
    expect((await ask("penned-portrait-nothing")).status).toBe(404);
  });

  it("draws each stand-in as a PNG for staff, kept briefly and privately", async () => {
    for (const name of Object.keys(PLACEHOLDER_IMAGES)) {
      const res = await ask(name);
      expect(res.status, name).toBe(200);
      expect(res.headers.get("content-type"), name).toBe("image/png");
      expect(res.headers.get("cache-control"), name).toBe("private, max-age=300");
    }
  });

  it("draws every shared year card sample with the real card renderer", async () => {
    for (const sample of PENNED_PICTURE_SAMPLES) {
      const res = await ask(pennedPictureName(sample.id));
      expect(res.status, sample.id).toBe(200);
      expect(res.headers.get("content-type"), sample.id).toBe("image/png");
      expect((await res.arrayBuffer()).byteLength, sample.id).toBeGreaterThan(1000);
    }
  });

  it("draws every sample's Instagram portrait (3:4, 1200 x 1600) with the real portrait renderer", async () => {
    for (const sample of PENNED_PICTURE_SAMPLES) {
      const res = await ask(pennedPortraitName(sample.id));
      expect(res.status, sample.id).toBe(200);
      expect(res.headers.get("content-type"), sample.id).toBe("image/png");
      const png = Buffer.from(await res.arrayBuffer());
      expect(png.readUInt32BE(16), `${sample.id} width`).toBe(1200);
      expect(png.readUInt32BE(20), `${sample.id} height`).toBe(1600);
    }
  });
});
