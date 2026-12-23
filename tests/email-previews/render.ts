import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, firefox, webkit, type BrowserType } from "playwright";

/**
 * Renders an email's final HTML in real browser engines and takes screenshots (docs/product/EMAIL_BROADCASTS.md, "Rendering previews").
 * For engineers and CI, never for staff: the engines are stand-ins for mail apps, not the apps.
 *
 * - WebKit approximates Apple Mail (both draw with WebKit), Chromium approximates Gmail on the web, Firefox is a third opinion.
 * - Desktop (800 wide) and phone (375 wide), each in light and dark (`colorScheme`), so the email's own dark-mode styles show.
 * - Offline and still: every request is refused (a fixture has no network, so nothing changes between runs), animations are off.
 * - Outlook for Windows (Word's engine) is not here and cannot be imitated by any free tool.
 */
export const ENGINES: Record<string, BrowserType> = { chromium, webkit, firefox };
export const VIEWPORTS = { desktop: { width: 800, height: 900 }, phone: { width: 375, height: 800 } } as const;
export const SCHEMES = ["light", "dark"] as const;

export type Shot = { engine: string; viewport: keyof typeof VIEWPORTS; scheme: (typeof SCHEMES)[number]; file: string; bytes: Buffer };

/** The folder screenshots go to: outside the repo, so nothing from a run can be committed. */
export const previewsDir = () => process.env.EMAIL_PREVIEWS_OUT ?? path.join(process.env.TMPDIR ?? "/tmp", "hub-email-previews");

export async function renderEmail(html: string, name: string, { outDir = previewsDir(), engines = Object.keys(ENGINES) }: { outDir?: string; engines?: string[] } = {}): Promise<Shot[]> {
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, `${name}.html`), html);
  const shots: Shot[] = [];
  for (const engine of engines) {
    const browser = await ENGINES[engine].launch();
    try {
      for (const viewport of Object.keys(VIEWPORTS) as Array<keyof typeof VIEWPORTS>) {
        for (const scheme of SCHEMES) {
          const context = await browser.newContext({ viewport: VIEWPORTS[viewport], colorScheme: scheme, deviceScaleFactor: 1, reducedMotion: "reduce" });
          await context.route("**/*", (route) => (route.request().url().startsWith("data:") || route.request().url() === "about:blank" ? route.continue() : route.abort()));
          const page = await context.newPage();
          await page.setContent(html, { waitUntil: "load" });
          const bytes = await page.screenshot({ fullPage: true, animations: "disabled", type: "png" });
          const file = path.join(outDir, `${name}.${engine}.${viewport}.${scheme}.png`);
          writeFileSync(file, bytes);
          shots.push({ engine, viewport, scheme, file, bytes });
          await context.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
  return shots;
}
