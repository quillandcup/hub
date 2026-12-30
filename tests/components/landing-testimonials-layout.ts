import { vi } from "vitest";

/**
 * jsdom has no layout: give the sideways strip, the cards and the quotes the sizes a browser would measure. The strip is `clientWidth`
 * wide (and `scrollWidth` of content), a card is 280 wide with 20 between cards, and a quote is taller than its clamped box when it
 * holds "A very long quote" (outside the dialog, where nothing is clamped).
 */
export function mockLayout({ strip }: { strip?: { scrollWidth: number; clientWidth: number } }) {
  const scrollLeft = { value: 0 };
  const isStrip = (el: HTMLElement) => el.getAttribute("role") === "region";
  vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isStrip(this) && strip ? strip.scrollWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (this: HTMLElement) {
    return isStrip(this) && strip ? strip.clientWidth : 0;
  });
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.tagName === "BLOCKQUOTE" && this.textContent!.includes("A very long quote") && !this.closest("dialog") ? 400 : 100;
  });
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => 100);
  vi.spyOn(HTMLElement.prototype, "scrollLeft", "get").mockImplementation(() => scrollLeft.value);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const rect = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 0, height: 0, x: left, y: 0, toJSON() {} }) as DOMRect;
    if (isStrip(this)) return rect(0, strip?.clientWidth ?? 0);
    const list = this.parentElement;
    if (list?.classList.contains("testimonials-row")) return rect([...list.children].indexOf(this) * 300 - scrollLeft.value, 280);
    return rect(0, 0);
  });
  return scrollLeft;
}
