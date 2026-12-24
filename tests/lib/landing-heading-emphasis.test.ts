import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { escapeHeading, headingPieces, plainHeading } from "@/lib/landing/heading-emphasis";

const em = (...children: unknown[]) => ({ tag: "em", children });
const strong = (...children: unknown[]) => ({ tag: "strong", children });

describe("headingPieces", () => {
  it("leaves a plain heading as it was", () => {
    expect(headingPieces("Write a little, every day")).toEqual(["Write a little, every day"]);
    expect(headingPieces("")).toEqual([]);
  });

  it("reads *word* as italics and **word** as bold", () => {
    expect(headingPieces("A *perfect* start")).toEqual(["A ", em("perfect"), " start"]);
    expect(headingPieces("A **perfect** start")).toEqual(["A ", strong("perfect"), " start"]);
    expect(headingPieces("*two words* here")).toEqual([em("two words"), " here"]);
  });

  it("reads both together, one inside the other, and three stars as both", () => {
    expect(headingPieces("***both***")).toEqual([strong(em("both"))]);
    expect(headingPieces("**bold and *italic* inside**")).toEqual([strong("bold and ", em("italic"), " inside")]);
    expect(headingPieces("*italic and **bold** inside*")).toEqual([em("italic and ", strong("bold"), " inside")]);
    expect(headingPieces("**a *b***")).toEqual([strong("a ", em("b"))]);
  });

  it("reads an italic word at the start of bold text (what an import makes of bold with an italic first word)", () => {
    expect(headingPieces("is ***perfect* for you if...**")).toEqual(["is ", strong(em("perfect"), " for you if...")]);
  });

  it("keeps a star that has nothing to close it, or that sits against a space, as a star", () => {
    expect(headingPieces("5* hotels")).toEqual(["5* hotels"]);
    expect(headingPieces("2 * 3 * 4")).toEqual(["2 * 3 * 4"]);
    expect(headingPieces("Only *one star")).toEqual(["Only *one star"]);
    expect(headingPieces("A * b*")).toEqual(["A * b*"]);
    expect(headingPieces("**")).toEqual(["**"]);
    expect(headingPieces("a ** b")).toEqual(["a ** b"]);
  });

  it("takes an escaped star literally", () => {
    expect(headingPieces("Not \\*this\\* one")).toEqual(["Not *this* one"]);
    expect(headingPieces("back\\\\slash")).toEqual(["back\\slash"]);
  });

  it("never makes markup of words: tags and entities stay text", () => {
    expect(headingPieces("*<script>alert(1)</script>*")).toEqual([em("<script>alert(1)</script>")]);
    expect(headingPieces("<b>not bold</b> &amp;")).toEqual(["<b>not bold</b> &amp;"]);
  });

  it("stops nesting at a few levels, so a long run of stars can't make the work grow", () => {
    const deep = `${"*a ".repeat(40)}${"b* ".repeat(40)}`;
    expect(plainHeading(deep).length).toBeGreaterThan(0);
  });
});

describe("plainHeading", () => {
  it("is the words without the marks", () => {
    expect(plainHeading("The 180 Program is ***perfect* for you if...**")).toBe("The 180 Program is perfect for you if...");
    expect(plainHeading("plain")).toBe("plain");
  });
});

describe("escapeHeading", () => {
  it("makes any words safe to put in a heading: they read back as they were", () => {
    expect(plainHeading(escapeHeading("5* hotels *and* **more** \\ here"))).toBe("5* hotels *and* **more** \\ here");
    expect(headingPieces(escapeHeading("*x*"))).toEqual(["*x*"]);
  });

  it("holds for any text (property)", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("a", "b", " ", "*", "\\", "_", ".") }), (text) => {
        expect(plainHeading(escapeHeading(text))).toBe(text);
        expect(headingPieces(escapeHeading(text)).every((p) => typeof p === "string")).toBe(true);
      }),
    );
  });

  it("never loses a word, whatever stars are around it (property)", () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom("a", "b", " ", "*", "\\") }), (text) => {
        const words = (s: string) => s.replace(/[*\\\s]/g, "");
        expect(words(plainHeading(text))).toBe(words(text));
      }),
    );
  });
});
