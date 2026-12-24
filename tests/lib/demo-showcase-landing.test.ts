import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { homePageFromFile, leaksIn, sanitizeHomePage } from "@/tests/demo/showcase-landing";

/** A page shaped like the builder's (blocks with props, nested lists), with every kind of thing the sanitiser must handle. */
const page = () => ({
  content: [
    {
      type: "FinisherCards",
      props: {
        items: [
          { type: "FinisherCard", props: { name: "[Name]", kind: "[Kind of book]", dayOne: "[Where she started]", theEnd: "[What she finished, and how long it took]", href: "" } },
          { type: "FinisherCard", props: { name: "[Name]", kind: "[Kind of book]", dayOne: "[Where she started]", theEnd: "[What she finished]", href: "https://elsewhere.test/story" } },
        ],
      },
    },
    { type: "ComingUp", props: { col1: [{ props: { items: [{ title: "[Name]", when: "[Dates · place]", availability: "[Spots left]" }] } }], col2: [{ props: { items: [{ title: "[Name]", when: "[Date and time]" }] } }] } },
    { type: "Schedule", props: { items: [{ text: "Hosted by [Host name], who has hosted [number] prickles." }, { text: "Hosted by [Host name] · first-timers welcome" }] } },
    { type: "OptInForm", props: { kajabiFormId: "2149590042", href: "https://example.com/thanks", note: "No spam." } },
    { type: "Odd", props: { label: "[Something unexpected]" } },
  ],
});

describe("sanitizeHomePage", () => {
  const clean = sanitizeHomePage(page()) as unknown as ReturnType<typeof page>;
  const flat = JSON.stringify(clean);

  it("fills every placeholder in brackets with invented text, by what it stands for", () => {
    expect(flat).not.toMatch(/\[[A-Z]/);
    const [one, two] = (clean.content[0].props as { items: { props: Record<string, string> }[] }).items;
    expect(one.props.name).toBe("Ada Example");
    expect(two.props.name).toBe("Bea Sample");
    expect(one.props.kind).toBe("Cozy mystery");
    expect(one.props.theEnd).toMatch(/^THE END/);
  });

  it("names events and a session apart: the left column's events, the right column's session", () => {
    const coming = clean.content[1].props as { col1: { props: { items: Record<string, string>[] } }[]; col2: { props: { items: Record<string, string>[] } }[] };
    expect(coming.col1[0].props.items[0]).toEqual({ title: "Winter Writing Retreat", when: "Jan 22 to 25 · online", availability: "6 spots left" });
    expect(coming.col2[0].props.items[0]).toEqual({ title: "Bring a scene that is stuck", when: "Tuesday, 7:00 pm ET" });
  });

  it("fills placeholders inside a sentence, and any other one with a plain word", () => {
    expect(flat).toContain("Hosted by Hazel Hosting, who has hosted 120 prickles.");
    expect(flat).toContain("Hosted by Hazel Hosting · first-timers welcome");
    expect((clean.content[4].props as { label: string }).label).toBe("Example");
  });

  it("empties a link out of example.com, keeps one into it, and replaces a form id", () => {
    expect((clean.content[0].props as { items: { props: { href: string } }[] }).items[1].props.href).toBe("");
    expect((clean.content[3].props as { href: string; kajabiFormId: string }).href).toBe("https://example.com/thanks");
    expect((clean.content[3].props as { kajabiFormId: string }).kajabiFormId).toBe("demo-form");
  });

  it("does not change its input, and passes numbers, booleans and null through", () => {
    const input = page();
    sanitizeHomePage(input);
    expect(input).toEqual(page());
    expect(sanitizeHomePage({ a: 1, b: true, c: null, d: [] })).toEqual({ a: 1, b: true, c: null, d: [] });
  });

  it("leaves nothing for the leak scan to find", () => {
    expect(leaksIn(clean)).toEqual([]);
  });
});

describe("leaksIn", () => {
  it("finds an email address, a link out of example.com, a long number and a leftover placeholder, and says where", () => {
    const found = leaksIn({ a: { b: "write to person@elsewhere.test" }, c: ["see https://elsewhere.test/x"], d: "id 123456789", e: "[Name]", f: "fine, and https://www.example.com/ok" });
    expect(found).toEqual([
      "a.b: an email address",
      "c.0: a link out of example.com",
      "d: a long number",
      "e: a placeholder in brackets",
    ]);
  });

  it("is quiet about short numbers, example.com subdomains and non-text values", () => {
    expect(leaksIn({ a: "60,000+ words", b: "https://books.example.com/x", c: 12345678901, d: null })).toEqual([]);
  });
});

describe("homePageFromFile", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "home-"));

  it("is null when the file is not there (CI never has it)", () => {
    expect(homePageFromFile(path.join(dir, "missing.json"))).toBeNull();
  });

  it("reads and cleans the file", () => {
    const file = path.join(dir, "page.json");
    writeFileSync(file, JSON.stringify(page()));
    expect(JSON.stringify(homePageFromFile(file))).not.toMatch(/\[[A-Z]|2149590042|elsewhere/);
  });

  it("refuses a page that still holds something it must not show", () => {
    const file = path.join(dir, "leaky.json");
    writeFileSync(file, JSON.stringify({ text: "Contact person@elsewhere.test" }));
    expect(() => homePageFromFile(file)).toThrow(/must not be shown/);
  });
});
