/** Sizes and the arithmetic of the Demo gallery's workspace: the resizable nav and the "fit the device to the pane" scale. Pure, so it is tested without a browser. */

export const NAV_MIN = 180;
export const NAV_MAX = 480;
export const NAV_DEFAULT = 256;
/** What one arrow key moves the nav edge. */
export const NAV_STEP = 16;

export const NAV_WIDTH_KEY = "gallery.navWidth";
export const NAV_OPEN_KEY = "gallery.navOpen";

/** Room the preview leaves around the device so its edge is not against the pane's. */
export const PREVIEW_PADDING = 16;

export type ZoomMode = "fit" | "full";

export function clampNavWidth(width: number): number {
  if (!Number.isFinite(width)) return NAV_DEFAULT;
  return Math.min(NAV_MAX, Math.max(NAV_MIN, Math.round(width)));
}

/** A width read back from localStorage: anything that is not a number is the default, and a number outside the range is pulled in. */
export function parseStoredNavWidth(raw: string | null): number {
  if (raw === null || raw.trim() === "") return NAV_DEFAULT;
  return clampNavWidth(Number(raw));
}

/** The nav is open unless it was stored as closed. */
export function parseStoredNavOpen(raw: string | null): boolean {
  return raw !== "0";
}

/**
 * The scale that shows the whole device in the pane: the smaller of the two ratios, never above 1 (a device is not blown up to fill
 * the room). A pane that has not been measured yet (zero) leaves the device at full size.
 */
export function fitScale(pane: { width: number; height: number }, device: { width: number; height: number }, padding = PREVIEW_PADDING): number {
  if (pane.width <= 0 || pane.height <= 0 || device.width <= 0 || device.height <= 0) return 1;
  const w = Math.max(1, pane.width - padding * 2) / device.width;
  const h = Math.max(1, pane.height - padding * 2) / device.height;
  return Math.min(1, w, h);
}

/** The scale to draw at: fitted, or 1 for "100%". */
export function previewScale(mode: ZoomMode, pane: { width: number; height: number }, device: { width: number; height: number }): number {
  return mode === "fit" ? fitScale(pane, device) : 1;
}
