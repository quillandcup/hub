"use client";

import { useId, useState } from "react";
import { Inspector, type InspectorNodeContext } from "@react-email/editor/ui";
import Icon from "@/components/Icon";

/**
 * The side panel for colors, sizes and spacing of whatever is selected (the library's Inspector, which needs the `EmailTheming`
 * plugin already in `broadcastExtensions`). Everything it sets is written onto the block as an inline style or attribute, and
 * `composeReactEmail` inlines it into the sent HTML (`tests/components/email-editor-extensions.test.ts` checks each one).
 *
 * Curated for mail apps, so the panel only offers what survives Outlook (which draws mail with Word's engine, ignoring much of CSS):
 * - Text blocks (paragraphs, headings, lists, quotes): text color, size, line height, bold/italic/underline, alignment and a
 *   background color. No padding, border or width on text: Outlook drops padding and borders on paragraphs and headings.
 * - Buttons, images, sections and columns (drawn as table cells or the library's Outlook-safe button): size, spacing, border,
 *   background; images also their description.
 * - The whole email: the color around the email and the email's own color. Not the container width (a wider email breaks on
 *   phones and Outlook) nor rounded corners (Outlook draws them square).
 */

/** One block's controls, chosen by what mail apps draw faithfully. */
export function NodeControls(context: InspectorNodeContext) {
  switch (context.nodeType) {
    case "image":
      return (
        <>
          <Inspector.Attributes {...context} />
          <Inspector.Size {...context} />
          <Inspector.Padding {...context} />
        </>
      );
    case "button":
      return (
        <>
          <Inspector.Typography {...context} />
          <Inspector.Size {...context} />
          <Inspector.Padding {...context} />
          <Inspector.Border {...context} />
          <Inspector.Background {...context} />
        </>
      );
    case "section":
    case "div":
      return (
        <>
          <Inspector.Background {...context} />
          <Inspector.Padding {...context} />
          <Inspector.Border {...context} />
        </>
      );
    case "twoColumns":
    case "threeColumns":
    case "fourColumns":
      return (
        <>
          <Inspector.ColumnSpacing {...context} />
          <Inspector.Typography {...context} />
          <Inspector.Padding {...context} />
          <Inspector.Background {...context} />
        </>
      );
    default:
      return (
        <>
          <Inspector.Typography {...context} />
          <Inspector.Background {...context} />
        </>
      );
  }
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId();
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
  return (
    <div className="flex items-center justify-between gap-2 py-1 text-sm">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="h-7 w-12 cursor-pointer rounded border border-slate-300 bg-white" />
    </div>
  );
}

export default function InspectorPanel() {
  const [open, setOpen] = useState(false);
  const panel = useId();
  return (
    <div className="@columns:w-64 @columns:shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-50 @columns:hidden dark:border-slate-600 dark:hover:bg-slate-800"
      >
        <Icon name="styles" />
        {open ? "Hide colors and spacing" : "Colors and spacing"}
      </button>
      {/* A light card in both themes, like the email canvas: the library's controls are drawn for a light background. */}
      <div id={panel} className={`broadcast-inspector ${open ? "block" : "hidden"} mt-2 rounded-md border-2 border-slate-300 bg-white p-3 text-slate-900 shadow-sm @columns:mt-0 @columns:block dark:border-slate-500`}>
        <p className="mb-2 text-xs text-slate-600">Click a block or select text to change its color, size and spacing.</p>
        <Inspector.Root className="space-y-2">
          <Inspector.Breadcrumb />
          <Inspector.Document>
            {({ findStyleValue, setGlobalStyle }) => (
              <>
                <ColorField label="Background around the email" value={String(findStyleValue("body", "backgroundColor") ?? "")} onChange={(v) => setGlobalStyle("body", "backgroundColor", v)} />
                <ColorField label="Email color" value={String(findStyleValue("container", "backgroundColor") ?? "")} onChange={(v) => setGlobalStyle("container", "backgroundColor", v)} />
              </>
            )}
          </Inspector.Document>
          <Inspector.Node>{(context) => <NodeControls {...context} />}</Inspector.Node>
          <Inspector.Text />
        </Inspector.Root>
      </div>
    </div>
  );
}
