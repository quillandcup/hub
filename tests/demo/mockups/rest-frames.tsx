/**
 * The card Slack draws under a shared link, for the changelog screenshot of the link previews, drawn from the page's real Open
 * Graph tags. Like the other frames it shows the content faithfully and the surroundings plausibly; it is not pixel-identical to
 * Slack. (The notification frames and the Slack Home tab are the Demo gallery's own, which the scenes screenshot.)
 */
const FONT = `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const page = (css: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Slack</title><style>*{box-sizing:border-box}body{margin:0;padding:24px;font-family:${FONT};background:#e9ecf1}${css}</style></head><body>${body}</body></html>`;

export interface LinkPreview {
  url: string;
  title: string;
  description: string;
  image: string;
}

/** A shared link as Slack draws it: the link in the message, then the card with the site, title, description and the large image. */
export function linkPreviewPage(preview: LinkPreview, senderName: string): string {
  const css = `
  [data-frame]{width:720px;border:1px solid #ddd;border-radius:10px;overflow:hidden;background:#fff;color:#1d1c1d;padding:18px 20px 24px}
  .who{font-weight:700;font-size:15px}.who small{font-weight:400;color:#616061;margin-left:6px}
  .link{color:#1264a3;font-size:15px;margin:4px 0 8px;word-break:break-all}
  .card{border-left:4px solid #dddddd;padding-left:12px;max-width:520px}
  .site{font-size:13px;font-weight:700;margin-bottom:2px}.t{font-size:15px;font-weight:700;color:#1264a3;margin-bottom:2px}
  .d{font-size:15px;line-height:1.4;margin-bottom:8px}.card img{display:block;width:100%;border-radius:8px}`;
  const host = new URL(preview.url).host;
  return page(
    css,
    `<div data-frame><div class="who">${esc(senderName)}<small>10:42</small></div><div class="link">${esc(preview.url)}</div><div class="card"><div class="site">${esc(host)}</div><div class="t">${esc(preview.title)}</div><div class="d">${esc(preview.description)}</div><img src="${esc(preview.image)}" alt=""></div></div>`,
  );
}
