/**
 * What the preview does to the email's HTML to show how mail apps treat it in dark mode. Both are simulations, labelled so in the
 * screen: what a real app does differs by app and version, so the real-inbox checklist is still the check.
 *
 * - `own-dark`: apps that obey the email's own dark-mode styles (Apple Mail, Outlook on Mac and phones) switch on every
 *   `@media (prefers-color-scheme: dark)` rule the email carries.
 * - `inverted`: apps that recolor the email themselves (Gmail's apps, Outlook.com and others turn light backgrounds dark and dark
 *   text light, whatever the email says) are imitated with an inverting filter; pictures are inverted back so they look as they are.
 */
export type PreviewTheme = "light" | "own-dark" | "inverted";

export const PREVIEW_THEMES: Array<{ id: PreviewTheme; label: string; note: string }> = [
  { id: "light", label: "Light", note: "" },
  { id: "own-dark", label: "Dark, the email's own", note: "Simulation: shows the email's dark-mode styles, as Apple Mail and Outlook on Mac and phones do." },
  { id: "inverted", label: "Dark, colors flipped", note: "Simulation: imitates apps that flip an email's colors themselves (Gmail's apps, Outlook.com). Real apps differ in detail." },
];

const INVERT_CSS = "html{filter:invert(1) hue-rotate(180deg);background:#fff}img,video{filter:invert(1) hue-rotate(180deg)}";

const DARK_QUERY = /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi;

/**
 * The email's HTML ready to show in the preview frame for a theme. The frame follows the viewer's own color setting, so the email's dark
 * rules are switched off (light, and the flipped colors, which start from the light email) or on (the email's own) on purpose.
 */
export function previewHtml(html: string, theme: PreviewTheme): string {
  if (theme === "light") return html.replace(DARK_QUERY, "@media not all");
  if (theme === "own-dark") return `${html.replace(DARK_QUERY, "@media all")}<style>html{background:#121212}</style>`;
  return `${html.replace(DARK_QUERY, "@media not all")}<style>${INVERT_CSS}</style>`;
}

export type PreviewWidth = "desktop" | "phone";

/** Pixel widths of the frame: a phone is 375 wide, a desktop mail window about 800. */
export const PREVIEW_WIDTHS: Record<PreviewWidth, { label: string; px: number }> = {
  desktop: { label: "Desktop", px: 800 },
  phone: { label: "Phone", px: 375 },
};

/**
 * The email's `<style>` elements with the page's nonce. A preview is an iframe's `srcdoc`, which holds the page's policy (src/lib/csp.ts:
 * `style-src` takes nonced `<style>` tags only), so without it the browser drops the email's own rules (its phone and dark-mode styles)
 * and the preview would not show what a mail app shows. Only for previews; a real email goes out as it is rendered.
 */
export function withStyleNonce(html: string, nonce: string): string {
  return html.replace(/<style(?![^>]*\snonce=)/g, `<style nonce="${nonce}"`);
}
