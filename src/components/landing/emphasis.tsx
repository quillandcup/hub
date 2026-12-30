import type { ReactNode } from "react";
import { headingPieces, type HeadingPiece } from "@/lib/landing/heading-emphasis";

/** Emphasised pieces (`*italic*`, `**bold**`, heading-emphasis.ts) as elements, never as HTML. */
export const emphasised = (pieces: HeadingPiece[]): ReactNode[] =>
  pieces.map((piece, i) => (typeof piece === "string" ? piece : piece.tag === "em" ? <em key={i}>{emphasised(piece.children)}</em> : <strong key={i}>{emphasised(piece.children)}</strong>));

/** A line of text with its `*italic*` and `**bold**` drawn; text with no marks comes out as it went in. */
export const emphasisedText = (text: string): ReactNode[] => emphasised(headingPieces(text));
