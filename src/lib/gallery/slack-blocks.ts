import { APP_URL } from "@/lib/config";

/**
 * Slack fetches a message's pictures from the absolute address the block holds (`${APP_URL}/penned/gift.gif`). The gallery draws the
 * same blocks in the browser, whose `img-src` allows this page's own origin, and the page is not always served from `APP_URL` (the
 * scene stack, a preview deployment). So a picture under this app's own address is drawn from its path, which the browser fetches from
 * wherever the page is served. Other hosts are left alone: the content security policy is not widened.
 */
export function sameOriginImages<T>(value: T, origin: string = APP_URL): T {
  if (Array.isArray(value)) return value.map((item) => sameOriginImages(item, origin)) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = key === "image_url" && typeof item === "string" ? pathOnOrigin(item, origin) : sameOriginImages(item, origin);
    }
    return out as T;
  }
  return value;
}

function pathOnOrigin(address: string, origin: string): string {
  try {
    const url = new URL(address);
    return url.origin === new URL(origin).origin ? `${url.pathname}${url.search}` : address;
  } catch {
    return address;
  }
}
