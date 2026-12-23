import { describe, expect, it } from "vitest";
import { aggregateLayouts, analyzeEmail, formatLayoutReport, signatureOf } from "@/lib/kajabi/email-layouts";

const newsletter = `<html><head><style>
  body { font-family: 'Playfair Display', serif; color: #333; }
  .cta { background-color: #a64d79; }
  h1 { font-size: 30px; }
</style></head><body>
<table width="600" bgcolor="#ffffff"><tr><td>
  <img src="https://example.com/hero.png" width="600">
  <h1>A Fake Headline</h1>
  <p style="font-size:16px;color:#555555">First fake paragraph.</p>
  <p>Second fake paragraph.</p>
  <table><tr><td><a href="https://example.com/go" style="background-color:#a64d79;color:#ffffff;border-radius:4px;padding:10px 20px">Fake Button Label</a></td></tr></table>
  <p>Third fake paragraph.</p>
  <hr>
  <img src="https://example.com/pixel.gif" width="1">
  <p><a href="https://example.com/unsubscribe">Unsubscribe</a> from fake emails</p>
</td></tr></table></body></html>`;

const plain = `<html><body><p>One fake paragraph.</p><p>Another fake paragraph.</p><p><a href="https://example.com/u">unsubscribe</a></p></body></html>`;

const columns = `<html><body><table width="640"><tr>
  <td><img src="https://example.com/a.png" width="300"><p>Left fake text</p></td>
  <td><img src="https://example.com/b.png" width="300"><p>Right fake text</p></td>
</tr></table><ul><li>Fake item</li></ul></body></html>`;

describe("analyzeEmail", () => {
  it("reads blocks, counts, button position, widths and styles from a designed email", () => {
    const layout = analyzeEmail(newsletter);
    expect(layout).toMatchObject({ images: 1, heroImage: true, headings: 1, paragraphs: 3, buttons: 1, dividers: 1, footer: true, containerWidth: 600, imageWidths: [600] });
    expect(layout.buttonPositions).toEqual(["middle"]);
    expect(layout.buttonStyles).toEqual([{ background: "#a64d79", color: "#ffffff", radius: "4px" }]);
    expect(signatureOf(layout.blocks)).toBe("IMG>H>P*>BTN>P>HR>FOOT");
    expect(layout.fontFamilies).toContain("Playfair Display");
    expect(layout.fontSizes).toEqual(expect.arrayContaining([16, 30]));
    expect(layout.textColors).toEqual(expect.arrayContaining(["#555555", "#333333"]));
    expect(layout.backgroundColors).toEqual(expect.arrayContaining(["#ffffff", "#a64d79"]));
  });

  it("does not count a tracking pixel as an image", () => {
    expect(analyzeEmail(newsletter).images).toBe(1);
  });

  it("reads a plain email, columns, and a list", () => {
    const p = analyzeEmail(plain);
    expect(p).toMatchObject({ paragraphs: 2, buttons: 0, images: 0, heroImage: false, footer: true });
    expect(signatureOf(p.blocks)).toBe("P*>FOOT");
    const c = analyzeEmail(columns);
    expect(c.columns).toBe(1);
    expect(c.containerWidth).toBe(640);
    expect(signatureOf(c.blocks)).toContain("IMG");
    expect(c.blocks).toContain("LIST");
  });

  it("says a button before, among and after the paragraphs", () => {
    const html = (parts: string) => `<html><body>${parts}</body></html>`;
    const button = `<a href="https://example.com" class="button">Go</a>`;
    expect(analyzeEmail(html(`${button}<p>text</p>`)).buttonPositions).toEqual(["start"]);
    expect(analyzeEmail(html(`<p>text</p>${button}`)).buttonPositions).toEqual(["end"]);
    expect(analyzeEmail(html(`<p>a</p>${button}<p>b</p>`)).buttonPositions).toEqual(["middle"]);
  });

  it("treats a link alone in a colored cell as a button, and an ordinary link in text as no button", () => {
    expect(analyzeEmail(`<table><tr><td bgcolor="#ff0000"><a href="https://example.com">Click</a></td></tr></table>`).buttons).toBe(1);
    expect(analyzeEmail(`<p>Read <a href="https://example.com">this</a> now</p>`).buttons).toBe(0);
  });

  it("finds a divider drawn as a bordered empty cell, and an empty document", () => {
    expect(analyzeEmail(`<table><tr><td style="border-top:1px solid #ccc"></td></tr></table><p>text</p>`).dividers).toBe(1);
    expect(analyzeEmail("").blocks).toEqual([]);
  });
});

describe("signatureOf", () => {
  it("folds runs, leaves out column markers and stops after 14 blocks", () => {
    expect(signatureOf(["IMG", "IMG", "P", "P", "COLS", "BTN"])).toBe("IMG*>P*>BTN");
    expect(signatureOf([])).toBe("(empty)");
    const long = Array.from({ length: 20 }, (_, i) => (i % 2 ? "P" : "H")) as Parameters<typeof signatureOf>[0];
    expect(signatureOf(long).endsWith(">...")).toBe(true);
  });
});

describe("report", () => {
  const layouts = [newsletter, newsletter, plain, columns].map(analyzeEmail);
  const report = aggregateLayouts(layouts);

  it("counts structure across emails", () => {
    expect(report).toMatchObject({ emails: 4, withHeroImage: 2, withHeadline: 2, withFooter: 3, withColumns: 1, withDividers: 2 });
    expect(report.signatures.get("IMG>H>P*>BTN>P>HR>FOOT")).toBe(2);
    expect(report.containerWidths.get(600)).toBe(2);
    expect(report.buttonCounts.get(1)).toBe(2);
  });

  it("prints counts and structure, the most common signatures first, and none of the email's words", () => {
    const text = formatLayoutReport(report, { signatures: 2 });
    expect(text).toContain("Emails analysed: 4");
    expect(text).toContain("hero image first: 2 of 4 (50%)");
    expect(text).toMatch(/1\. IMG>H>P\*>BTN>P>HR>FOOT: 2 of 4 \(50%\)/);
    expect(text.split("\n").filter((l) => /^ {2}\d\. /.test(l))).toHaveLength(2);
    for (const word of ["Fake Headline", "Fake Button Label", "fake paragraph", "example.com", "Unsubscribe from"]) expect(text).not.toContain(word);
  });

  it("handles no emails", () => {
    expect(formatLayoutReport(aggregateLayouts([]))).toContain("Emails analysed: 0");
  });
});
