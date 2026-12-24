import type { ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import { SAMPLE_PICTURE_PATH } from "./layouts";

/**
 * A small picture of an email layout, drawn from the same editor document the layout is made of (so a saved layout and a built-in
 * one preview the same way). It is a sketch for choosing, not the email: the email itself is what the editor renders, and the
 * Preview button on the compose page shows that. Always on white paper with dark text, as an email is, in light and dark mode.
 */

const SCALE = 0.4;
/** The email is drawn this wide, then shrunk; the box it sits in is that width times `SCALE` and this tall (times `SCALE`). */
const PAPER_WIDTH = 600;
const PAPER_HEIGHT = 430;

const HEADINGS: Record<number, string> = {
  1: "mb-3 text-[30px] font-bold leading-tight",
  2: "mb-2 mt-4 text-[24px] font-bold leading-tight",
  3: "mb-1 text-[19px] font-bold leading-tight",
};

const align = (node: JSONContent): string => {
  const value = node.attrs?.alignment;
  return value === "center" ? "text-center" : value === "right" ? "text-right" : "";
};

const textOf = (node: JSONContent): string => (node.type === "text" ? (node.text ?? "") : (node.content ?? []).map(textOf).join(""));

function Blocks({ nodes }: { nodes: JSONContent[] | undefined }) {
  return <>{(nodes ?? []).map((node, index) => <Block key={index} node={node} />)}</>;
}

function Block({ node }: { node: JSONContent }): ReactNode {
  switch (node.type) {
    case "container":
    case "section":
    case "div":
      // A div here is what holds an aligned button; it passes its alignment down to its content.
      if (node.type === "div" && node.content?.[0]?.type === "button") return <Button node={node.content[0]} alignment={node.attrs?.alignment} />;
      return <Blocks nodes={node.content} />;
    case "heading":
      return <div className={`${HEADINGS[Number(node.attrs?.level)] ?? HEADINGS[2]} ${align(node)}`}>{textOf(node)}</div>;
    case "paragraph": {
      const small = /font-size:\s*1[0-3]px/.test(String(node.attrs?.style ?? ""));
      return <p className={`mb-3 ${small ? "text-[13px] text-slate-500" : "text-[17px] leading-snug"} ${align(node)}`}>{textOf(node) || " "}</p>;
    }
    case "blockquote":
      return <div className="mb-3 border-l-4 border-slate-300 pl-4 text-[18px] italic leading-snug text-slate-600">{textOf(node)}</div>;
    case "image": {
      const src = String(node.attrs?.src ?? "");
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={src.endsWith(SAMPLE_PICTURE_PATH) ? SAMPLE_PICTURE_PATH : src} alt="" className="mb-3 h-[150px] w-full rounded object-cover" />;
    }
    case "button":
      return <Button node={node} alignment={node.attrs?.alignment} />;
    case "horizontalRule":
      return <hr className="my-3 border-slate-300" />;
    case "twoColumns":
    case "threeColumns":
    case "fourColumns":
      return (
        <div className="mb-3 flex gap-5">
          {(node.content ?? []).map((column, index) => (
            <div key={index} className="min-w-0 flex-1">
              <Blocks nodes={column.content} />
            </div>
          ))}
        </div>
      );
    case "bulletList":
    case "orderedList":
      return <p className="mb-3 text-[17px] leading-snug">{textOf(node)}</p>;
    default:
      return <Blocks nodes={node.content} />;
  }
}

function Button({ node, alignment }: { node: JSONContent; alignment: unknown }) {
  const big = /font-size:\s*(1[8-9]|2\d)px/.test(String(node.attrs?.style ?? ""));
  const where = alignment === "center" ? "justify-center" : alignment === "right" ? "justify-end" : "justify-start";
  return (
    <div className={`mb-3 flex ${where}`}>
      <span className={`rounded bg-slate-900 font-medium text-white ${big ? "px-8 py-4 text-[20px]" : "px-6 py-3 text-[17px]"}`}>{textOf(node)}</span>
    </div>
  );
}

export default function LayoutPreview({ content }: { content: JSONContent }) {
  return (
    <div aria-hidden="true" className="relative mx-auto overflow-hidden rounded border border-slate-300 bg-white shadow-sm dark:border-slate-500" style={{ width: PAPER_WIDTH * SCALE, height: PAPER_HEIGHT * SCALE }}>
      <div className="pointer-events-none origin-top-left select-none bg-white p-6 text-slate-900" style={{ width: PAPER_WIDTH, height: PAPER_HEIGHT, transform: `scale(${SCALE})` }}>
        <Blocks nodes={content.content} />
      </div>
    </div>
  );
}
