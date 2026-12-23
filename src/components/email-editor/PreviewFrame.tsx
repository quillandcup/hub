"use client";

import { useState } from "react";
import { documentNonce } from "@/lib/csp-nonce";
import { PREVIEW_THEMES, PREVIEW_WIDTHS, previewHtml, withStyleNonce, type PreviewTheme, type PreviewWidth } from "@/lib/email-compat/preview";

const TOGGLE = "rounded border px-3 py-1 text-sm font-medium";
const ON = "border-plum-600 bg-plum-600 text-white";
const OFF = "border-slate-300 hover:bg-slate-50 dark:border-slate-600 dark:hover:bg-slate-800";

/**
 * The email as one person receives it, in a sandboxed frame, at a desktop or a phone width, in light or in a simulated dark mode.
 * The frame is empty-sandboxed: the email's own markup can't run anything here.
 */
export default function PreviewFrame({ subject, html }: { subject: string; html: string }) {
  const [width, setWidth] = useState<PreviewWidth>("desktop");
  const [theme, setTheme] = useState<PreviewTheme>("light");
  const note = PREVIEW_THEMES.find((t) => t.id === theme)?.note;
  // The frame holds the page's style policy: the email's own <style> rules (phone and dark mode) need the page's nonce to apply.
  const nonce = documentNonce();
  const shown = previewHtml(html, theme);

  return (
    <section aria-label="Preview">
      <h2 className="text-lg font-semibold">Preview</h2>
      <p className="text-sm text-slate-600 dark:text-slate-300">Subject: {subject}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Preview width" className="flex gap-1">
          {(Object.keys(PREVIEW_WIDTHS) as PreviewWidth[]).map((key) => (
            <button key={key} type="button" aria-pressed={width === key} onClick={() => setWidth(key)} className={`${TOGGLE} ${width === key ? ON : OFF}`}>
              {PREVIEW_WIDTHS[key].label}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Preview colors" className="flex flex-wrap gap-1">
          {PREVIEW_THEMES.map((t) => (
            <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)} className={`${TOGGLE} ${theme === t.id ? ON : OFF}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {note && <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{note}</p>}
      <div className="mt-2 overflow-x-auto">
        <iframe
          title="Email preview"
          sandbox=""
          srcDoc={nonce ? withStyleNonce(shown, nonce) : shown}
          style={{ width: PREVIEW_WIDTHS[width].px, maxWidth: "100%" }}
          className="mx-auto block h-[32rem] rounded border border-slate-300 bg-white dark:border-slate-600"
        />
      </div>
    </section>
  );
}
