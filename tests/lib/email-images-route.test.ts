import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ result: null as unknown }));
const upload = vi.hoisted(() => vi.fn());

vi.mock("@/lib/admin-auth", () => ({ requireActionPermission: vi.fn(async () => auth.result) }));
vi.mock("@/lib/supabase/service", () => ({
  createServiceRoleClient: () => ({
    storage: {
      from: () => ({ upload, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://storage.example.com/broadcast-images/${path}` } }) }),
    },
  }),
}));

import { POST } from "@/app/api/admin/email/images/route";
import { requireActionPermission } from "@/lib/admin-auth";

const png = () => sharp({ create: { width: 2, height: 2, channels: 3, background: "#ffffff" } }).png().toBuffer();

async function post(file?: Blob, headers: Record<string, string> = {}) {
  const form = new FormData();
  if (file) form.append("file", file, "picture.png");
  return POST(new NextRequest("http://localhost/api/admin/email/images", { method: "POST", body: form, headers }));
}

beforeEach(() => {
  auth.result = { ok: true };
  upload.mockReset();
  upload.mockResolvedValue({ data: null, error: null });
  vi.mocked(requireActionPermission).mockClear();
});

describe("POST /api/admin/email/images", () => {
  it("stores a picture and answers its public address", async () => {
    const response = await post(new Blob([new Uint8Array(await png())], { type: "image/png" }));
    expect(response.status).toBe(200);
    expect(requireActionPermission).toHaveBeenCalledWith("email.send");
    expect(await response.json()).toEqual({ url: expect.stringMatching(/^https:\/\/storage\.example\.com\/broadcast-images\/[0-9a-f]{64}\.png$/), width: 2, height: 2 });
  });

  it("answers 401 when nobody is signed in and 403 for a person without the permission, storing nothing", async () => {
    auth.result = { ok: false, error: "Not authenticated" };
    expect((await post(new Blob([new Uint8Array(await png())]))).status).toBe(401);
    auth.result = { ok: false, error: "Not authorized" };
    expect((await post(new Blob([new Uint8Array(await png())]))).status).toBe(403);
    expect(upload).not.toHaveBeenCalled();
  });

  it("answers 400 when there is no file, or what was sent is not a picture a mail app can show", async () => {
    expect((await post()).status).toBe(400);
    const notPicture = await post(new Blob(["<svg></svg>"], { type: "image/svg+xml" }));
    expect(notPicture.status).toBe(400);
    expect(await notPicture.json()).toEqual({ error: expect.any(String) });
    const webp = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#fff" } }).webp().toBuffer();
    expect((await post(new Blob([new Uint8Array(webp)]))).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });

  it("answers 413 for a request that says it is too large, before reading it", async () => {
    const response = await post(new Blob([new Uint8Array(await png())]), { "content-length": String(6 * 1024 * 1024) });
    expect(response.status).toBe(413);
    expect(upload).not.toHaveBeenCalled();
  });
});
