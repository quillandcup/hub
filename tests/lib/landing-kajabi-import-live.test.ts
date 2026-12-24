import { describe, it, expect } from "vitest";
import { mapKajabiPage } from "@/lib/landing/kajabi-import";
import { readLivePage } from "@/lib/landing/kajabi-live";
import type { KajabiLookups } from "@/lib/landing/kajabi-lookups";
import { block, exportSettings } from "@/tests/helpers/kajabi-export";

/**
 * The import read against the live page (docs/product/LANDING_PAGES.md, "The live page"): the sign-up form's fields, the header logo the export
 * doesn't carry, and where the export is not the page visitors see (a button, a block, words). Every fixture is made up.
 */

const OPTIONS = { siteUrl: "https://kajabi.example.test", coursesUrl: "https://courses.example.test", cdnBase: "https://cdn.example.test/prefix", year: 2031 };
type Puck = { type: string; props: Record<string, unknown> };
type Made = ReturnType<typeof block>;
type Note = { kind: string; text: string };

const lookupsFor = (html: string | null, path = "/example-page"): KajabiLookups => {
  const page = html === null ? null : readLivePage(html);
  return { pagePaths: {}, offerLinks: {}, countdowns: {}, live: page ? { ok: true, path, readOn: "May 10, 2031", page } : { ok: false, problem: "the live page couldn't be read" } };
};

/** One page section holding these blocks, a header with the given logo block settings, and the live page (or none). */
function map(blocks: Record<string, Made>, opts: { live?: string | null; logo?: Record<string, unknown> | null; header?: Record<string, unknown>; more?: Record<string, Made> } = {}) {
  const sections: Record<string, unknown> = { page: { type: "section", settings: {}, block_order: Object.keys(blocks), blocks } };
  if (opts.more) sections.more = { type: "section", settings: {}, block_order: Object.keys(opts.more), blocks: opts.more };
  if (opts.logo !== undefined) {
    sections.header = { type: "header", settings: { horizontal: "center", ...opts.header }, block_order: opts.logo ? ["lg"] : [], blocks: opts.logo ? { lg: block("logo", opts.logo) } : {} };
  }
  const result = mapKajabiPage(exportSettings({ order: opts.more ? ["page", "more"] : ["page"], sections }), { ...OPTIONS, lookups: opts.live === undefined ? undefined : lookupsFor(opts.live) });
  if (!result.ok) throw new Error(result.error);
  const top = result.data.content as Puck[];
  const inner = (top.find((s) => s.type === "Section" && (s.props.content as Puck[]).some((b) => b.type !== "Image"))?.props.content ?? []) as Puck[];
  return { result, top, inner, notes: result.notes as Note[] };
}
const has = (notes: Note[], kind: string, text: string) => notes.some((n) => n.kind === kind && n.text.includes(text));

/** The live page's html around some blocks: `<section id="section-page">` with each block under its key. */
const live = (...blocks: string[]) => `<html><body><div id="section-page">${blocks.join("")}</div></body></html>`;
const liveBlock = (key: string, kind: string, inner: string) => `<div id="block-${key}" class="block-type--${kind}">${inner}</div>`;
const liveButton = (key: string, label: string, href: string, extra = "") => `<a class="btn${extra}" href="${href}" kjb-settings-id="sections_page_blocks_${key}_settings_btn_background_color">${label}</a>`;
const liveForm = (id: string, ...inputs: string[]) => `<form action="https://www.kajabi.example.test/forms/${id}/form_submissions" method="post"><input type="hidden" name="authenticity_token" value="x" />${inputs.join("")}<button>Go</button></form>`;
const field = (name: string, placeholder: string, type = "text") => `<input type="${type}" name="form_submission[${name}]" placeholder="${placeholder}" />`;

describe("the sign-up form's fields", () => {
  const form = (over: Record<string, unknown> = {}) => block("form", { width: "7", form: "123456", text: "<p>Join the list</p>", btn_text: "Sign me up", disclaimer_text: "", thank_you: "", ...over });
  const formPage = (...inputs: string[]) => live(liveBlock("f1", "form", `<p>Join the list</p>${liveForm("123456", ...inputs)}`));

  it("turns on the Instagram handle where the live form asks for it, in the custom field the page names", () => {
    const html = formPage(field("name", "Name"), field("email", "Email", "email"), field("custom_1", "Instagram Handle"));
    const { inner, notes } = map({ f1: form() }, { live: html });
    expect(inner.find((b) => b.type === "OptInForm")!.props).toMatchObject({ kajabiFormId: "123456", instagramField: "custom_1" });
    expect(has(notes, "approximated", "asks for name, email, Instagram handle, as the live form does")).toBe(true);
    expect(has(notes, "approximated", "Kajabi's field custom_1")).toBe(true);
    expect(has(notes, "todo", "doesn't list the form's fields")).toBe(false);
  });

  it("does not guess the number: the field the page puts the handle in is the one used", () => {
    const html = formPage(field("name", "Name"), field("email", "Email", "email"), field("custom_3", "Instagram handle (optional)"));
    expect(map({ f1: form() }, { live: html }).inner.find((b) => b.type === "OptInForm")!.props.instagramField).toBe("custom_3");
  });

  it("leaves it off when the live form has no handle, and says what it asks that the form can't", () => {
    const html = formPage(field("name", "Name"), field("email", "Email", "email"), field("custom_2", "Favourite genre"), field("phone", "Phone"), field("custom_4", "Instagram"));
    const { inner, notes } = map({ f1: form() }, { live: html });
    expect(inner.find((b) => b.type === "OptInForm")!.props.instagramField).toBe("none");
    expect(has(notes, "approximated", "asks for name, email, as the live form does")).toBe(true);
    expect(has(notes, "left_out", 'also asks for "Favourite genre" (custom_2), "Phone" (phone), "Instagram" (custom_4)')).toBe(true);
  });

  it("says when the live form has no name or no email box", () => {
    const { notes } = map({ f1: form() }, { live: formPage(field("email", "Email", "email")) });
    expect(has(notes, "differs", "doesn't ask for a name")).toBe(true);
    const neither = map({ f1: form() }, { live: formPage(field("custom_9", "x")) }).notes;
    expect(has(neither, "differs", "doesn't ask for a name or an email")).toBe(true);
  });

  it("keeps the old to-do, with the reason, when the live page has no form with that id", () => {
    const { inner, notes } = map({ f1: form() }, { live: live(liveBlock("f1", "form", liveForm("999", field("name", "Name")))) });
    expect(inner.find((b) => b.type === "OptInForm")!.props.instagramField).toBe("none");
    expect(has(notes, "todo", "has no form with that id to read them from")).toBe(true);
  });

  it("keeps today's behaviour without the live page, and says how to get the fields", () => {
    const { inner, notes } = map({ f1: form() });
    expect(inner.find((b) => b.type === "OptInForm")!.props.instagramField).toBe("none");
    expect(has(notes, "todo", "turn on the Instagram handle in the editor")).toBe(true);
    expect(has(notes, "todo", "Give the live page's address in the import")).toBe(true);
  });

  it("does not use a form the export gives no usable id for", () => {
    const { inner } = map({ f1: form({ form: "not-a-number" }) }, { live: formPage(field("name", "Name"), field("custom_1", "Instagram Handle")) });
    expect(inner.find((b) => b.type === "OptInForm")!.props).toMatchObject({ kajabiFormId: "", instagramField: "none" });
  });
});

describe("the header logo", () => {
  const text = block("text", { width: "7", text: "<h1>Welcome</h1><p>Words</p>" });
  const emptyLogo = { logo: "", logo_type: "image", logo_text: "Encore", logo_width: "100", image_alt: "Header Logo" };
  const liveWithLogo = `<html><body><header id="section-header"><div id="block-lg"><img kjb-settings-id="sections_header_blocks_lg_settings_logo" alt="Header Logo" src="https://cdn.example.test/prefix/file-uploads/sites/1/images/Brand_Vertical-white-3x4.png" /></div></header><div id="section-page">${liveBlock("t1", "text", "<h1>Welcome</h1><p>Words</p>")}</div></body></html>`;

  it("is the live page's picture, small and centred above the first heading, when the export holds only the template's empty setting", () => {
    const { result, top, notes } = map({ t1: text }, { logo: emptyLogo, live: liveWithLogo, header: { background_color: "#ffffff", position: "static" } });
    expect(top).toHaveLength(1);
    const content = top[0].props.content as Puck[];
    expect(content.map((b) => b.type)).toEqual(["Image", "Heading", "RichText"]);
    expect(content[0].props).toMatchObject({ size: "tiny", align: "center", decorative: false, alt: "" });
    expect(result.pictures).toEqual([{ placeholder: content[0].props.imageAssetId, url: "https://cdn.example.test/prefix/file-uploads/sites/1/images/Brand_Vertical-white-3x4.png" }]);
    expect(result.logoBlockId).toBe(content[0].props.id);
    expect(has(notes, "approximated", "copied from the live page /example-page")).toBe(true);
    expect(has(notes, "todo", "has no description")).toBe(true);
    expect(has(notes, "left_out", "site name as text")).toBe(false);
  });

  it("is not set on a plum band when the header the export gives is light, whatever its file is called", () => {
    const light = map({ t1: text }, { logo: emptyLogo, live: liveWithLogo, header: { background_color: "#ffffff" } });
    expect(light.top).toHaveLength(1);
    expect(has(light.notes, "approximated", "plum band")).toBe(false);
    // A header with no colour of its own (over a picture, as on the other pages) keeps the old rule for a file named white.
    const bare = map({ t1: text }, { logo: emptyLogo, live: liveWithLogo, header: {} });
    expect(bare.top.map((s) => s.props.background)).toEqual(["plum", "none"]);
  });

  it("takes its size from the width Kajabi gives it", () => {
    const sized = (width: string) => (map({ t1: text }, { logo: { ...emptyLogo, logo_width: width }, live: liveWithLogo }).top[0].props.content as Puck[])[0].props.size;
    expect([sized("100"), sized("160"), sized("300"), sized("450"), sized("900")]).toEqual(["tiny", "tiny", "small", "medium", "full"]);
  });

  it("is asked for, not guessed, without the live page or when the live page has none", () => {
    const without = map({ t1: text }, { logo: emptyLogo });
    expect(without.top[0].props.content).toHaveLength(2);
    expect(has(without.notes, "todo", "Give the live page's address in the import to copy it from there")).toBe(true);
    expect(has(without.notes, "left_out", "site name as text")).toBe(false);
    const nothing = map({ t1: text }, { logo: emptyLogo, live: live(liveBlock("t1", "text", "<h1>Welcome</h1>")) });
    expect(has(nothing.notes, "todo", "It couldn't be read from the live page either")).toBe(true);
  });

  it("is never taken from an address that isn't https", () => {
    const plain = liveWithLogo.replace("https://cdn.example.test", "http://cdn.example.test");
    const { result } = map({ t1: text }, { logo: emptyLogo, live: plain });
    expect(result.pictures).toEqual([]);
  });

  it("stays a note when the header shows the site name as text, and a logo the export has is not replaced", () => {
    expect(has(map({ t1: text }, { logo: { ...emptyLogo, logo_type: "text" }, live: liveWithLogo }).notes, "left_out", "site name as text")).toBe(true);
    const own = map({ t1: text }, { logo: { ...emptyLogo, logo: "file-uploads/sites/1/images/own.png" }, live: liveWithLogo });
    expect(own.result.pictures[0].url).toBe("https://cdn.example.test/prefix/file-uploads/sites/1/images/own.png");
  });
});

describe("buttons that differ from the live page", () => {
  const price = (over: Record<string, unknown> = {}) =>
    block("pricing", { width: "6", name: "Plan One", price: "$99", heading: "Everything", text: "<ul><li>A</li></ul>", show_cta: true, btn_text: "Enroll Now", btn_action: "/resource_redirect/offers/AbC123", show_secondary_cta: true, secondary_btn_text: "Payment plan", secondary_btn_action: "/resource_redirect/offers/Pay456", ...over });
  const waitlist = block("cta", { width: "12", btn_text: "Not quite ready - waitlist!", btn_action: "/resource_redirect/landing_pages/42" });
  const pricePage = (...rest: string[]) => live(liveBlock("p1", "pricing", "<h4>Plan One</h4><h2>$99</h2><p>Everything</p><ul><li>A</li></ul>"), ...rest);

  it("follows the live page where it shows a waitlist and the export has checkout buttons", () => {
    const { inner, notes, result } = map({ p1: price(), w1: waitlist }, { live: pricePage(liveBlock("w1", "cta", liveButton("w1", "Yes! Add me to the waitlist", "/resource_redirect/landing_pages/42"))) });
    const plan = (inner.find((b) => b.type === "Pricing")!.props.items as Puck[])[0];
    expect(plan.props).toMatchObject({ buttonLabel: "", href: "" });
    expect(JSON.stringify(result.data)).not.toContain("AbC123");
    expect(JSON.stringify(result.data)).not.toContain("Pay456");
    expect(inner.filter((b) => b.type === "Button").map((b) => b.props.label)).toEqual(["Yes! Add me to the waitlist"]);
    expect(has(notes, "differs", 'The live page shows no button on the block "Plan One" (pricing) where this export has "Enroll Now" (/resource_redirect/offers/AbC123), which goes to a checkout page: the button is not imported.')).toBe(true);
    expect(has(notes, "differs", 'shows "Yes! Add me to the waitlist" (/resource_redirect/landing_pages/42)')).toBe(true);
    expect(has(notes, "differs", 'where this export has "Not quite ready - waitlist!"')).toBe(true);
  });

  it("puts what differs first and says the export may be an older version", () => {
    const { notes } = map({ p1: price(), w1: waitlist }, { live: pricePage(liveBlock("w1", "cta", liveButton("w1", "Yes!", "/x"))) });
    expect(notes[0]).toMatchObject({ kind: "differs" });
    expect(notes[0].text).toContain("This export is not the same as the live page /example-page (read May 10, 2031)");
    expect(notes[0].text).toContain("The export may be an older version of the page than the live one");
    expect(notes[0].text).toContain("nothing the live page shows as a waitlist becomes a checkout button");
    expect(notes.filter((n) => n.kind === "differs").length).toBeGreaterThan(1);
  });

  it("keeps the buttons the live page shows the same, and says nothing differs", () => {
    const withButtons = live(
      liveBlock("p1", "pricing", `<h4>Plan One</h4><h2>$99</h2><p>Everything</p><ul><li>A</li></ul>${liveButton("p1", "Enroll Now", "/resource_redirect/offers/AbC123")}${liveButton("p1", "Payment plan", "/resource_redirect/offers/Pay456", " secondary")}`),
      liveBlock("w1", "cta", liveButton("w1", "Not quite ready - waitlist!", "https://www.kajabi.example.test/resource_redirect/landing_pages/42/")),
    );
    const { inner, notes } = map({ p1: price(), w1: waitlist }, { live: withButtons });
    const plan = (inner.find((b) => b.type === "Pricing")!.props.items as Puck[])[0];
    expect(plan.props.buttonLabel).toBe("Enroll Now");
    expect(notes.some((n) => n.kind === "differs")).toBe(false);
    expect(has(notes, "approximated", "No difference was found between the export and the live page /example-page")).toBe(true);
  });

  it("uses the live page's label and link where only those differ, and adds a button only the live page has", () => {
    const html = live(
      liveBlock("p1", "pricing", `<h4>Plan One</h4><h2>$99</h2><p>Everything</p><ul><li>A</li></ul>${liveButton("p1", "Join the waitlist", "/resource_redirect/landing_pages/7")}`),
      liveBlock("w1", "cta", liveButton("w1", "Not quite ready - waitlist!", "/resource_redirect/landing_pages/42")),
    );
    const { inner, notes } = map({ p1: price(), w1: waitlist }, { live: html });
    const plan = (inner.find((b) => b.type === "Pricing")!.props.items as Puck[])[0];
    expect(plan.props).toMatchObject({ buttonLabel: "Join the waitlist" });
    expect(String(plan.props.href)).toContain("7");
    expect(has(notes, "differs", 'shows "Join the waitlist" (/resource_redirect/landing_pages/7) on the block "Plan One" (pricing) where this export has "Enroll Now" (/resource_redirect/offers/AbC123), a checkout button')).toBe(true);
    expect(has(notes, "differs", 'no button on the block "Plan One" (pricing) where this export has "Payment plan"')).toBe(true);
    const added = map({ p1: price({ show_cta: false, show_secondary_cta: false }) }, { live: live(liveBlock("p1", "pricing", `<h4>Plan One</h4><h2>$99</h2><p>Everything</p><ul><li>A</li></ul>${liveButton("p1", "Waitlist", "/w")}`)) });
    expect(has(added.notes, "differs", "which this export doesn't have")).toBe(true);
  });

  it("drops a call-to-action block that has no button on the live page, and says so once", () => {
    const { inner, notes } = map({ w1: waitlist, t1: block("text", { width: "7", text: "<p>Kept words on the page</p>" }) }, { live: live(liveBlock("w1", "cta", "<p>No button now</p>"), liveBlock("t1", "text", "<p>Kept words on the page</p>")) });
    expect(inner.some((b) => b.type === "Button")).toBe(false);
    expect(notes.filter((n) => n.text.includes("shows no button") && n.text.includes("Not quite ready")).length).toBe(1);
  });

  it("follows the live page for the button a text block carries and for a card's button", () => {
    const text = block("text", { width: "7", text: "<p>Some words here</p>", use_btn: true, btn_text: "Old label", btn_action: "/old" });
    const card = block("card", { width: "4", description: "<h4>A card</h4><p>words words</p>", show_cta: true, btn_text: "Old card", action: "/oldcard" });
    const html = live(
      liveBlock("t1", "text", `<p>Some words here</p>${liveButton("t1", "New label", "/new")}`),
      liveBlock("c1", "card", `<h4>A card</h4><p>words words</p>${liveButton("c1", "New card", "/newcard")}`),
    );
    const { inner, notes } = map({ t1: text, c1: card }, { live: html });
    expect(inner.find((b) => b.type === "Button")!.props).toMatchObject({ label: "New label" });
    expect(String(inner.find((b) => b.type === "Button")!.props.href)).toContain("/new");
    const item = (inner.find((b) => b.type === "CardGrid")!.props.items as Puck[])[0];
    expect(item.props).toMatchObject({ buttonLabel: "New card" });
    expect(has(notes, "differs", 'shows "New label" (/new)')).toBe(true);
    // And a text block's button the live page doesn't show is not imported.
    const gone = map({ t1: text }, { live: live(liveBlock("t1", "text", "<p>Some words here</p>")) });
    expect(gone.inner.some((b) => b.type === "Button")).toBe(false);
    expect(has(gone.notes, "differs", 'no button on the block')).toBe(true);
  });

  it("compares a link to another page by its path, so the site's own address and a path are the same", () => {
    const html = live(liveBlock("w1", "cta", liveButton("w1", "Not quite ready - waitlist!", "https://kajabi.example.test/resource_redirect/landing_pages/42")));
    expect(map({ w1: waitlist }, { live: html }).notes.some((n) => n.kind === "differs")).toBe(false);
  });
});

describe("blocks and words that differ from the live page", () => {
  const words = (text: string) => block("text", { width: "7", text: `<p>${text}</p>` });

  it("leaves out a block the live page doesn't show, and names it", () => {
    const html = live(liveBlock("a", "text", "<p>The first block has these words in it</p>"));
    const { inner, notes } = map({ a: words("The first block has these words in it"), b: words("A block taken off the page after the export") }, { live: html });
    expect(JSON.stringify(inner)).not.toContain("taken off the page");
    expect(has(notes, "differs", "doesn't show this block the export has, so it is not imported")).toBe(true);
    expect(has(notes, "differs", '"A block taken off the page after the export" (text)')).toBe(true);
  });

  it("does not report a section the live page shows empty as a section with nothing to import", () => {
    const html = `<html><body><div id="section-page"></div><div id="section-more">${liveBlock("m", "text", "<p>The other section is there</p>")}</div></body></html>`;
    const { notes } = map({ a: words("The first block has these words in it") }, { live: html, more: { m: words("The other section is there") } });
    expect(has(notes, "left_out", "had nothing that could be imported")).toBe(false);
    expect(has(notes, "differs", "doesn't show this block the export has")).toBe(true);
  });

  it("names the blocks whose words differ and keeps the export's words", () => {
    const html = live(liveBlock("a", "text", "<p>Completely different sentence now on the page</p>"));
    const { inner, notes } = map({ a: words("This is the older wording of the first block") }, { live: html });
    expect(JSON.stringify(inner)).toContain("older wording");
    expect(has(notes, "differs", 'The words of this block differ from the live page (the export has older text; the export\'s words are imported): "This is the older wording of the first block" (text)')).toBe(true);
  });

  it("is not fooled by punctuation, case or a block of a few words", () => {
    const html = live(liveBlock("a", "text", "<p>THIS is the   wording — of the first block!</p>"), liveBlock("b", "text", "<p>Hello</p>"));
    const { notes } = map({ a: words("This is the wording of the first block"), b: words("Hi") }, { live: html });
    expect(notes.some((n) => n.kind === "differs")).toBe(false);
  });

  it("names the blocks only the live page has, with what they start with", () => {
    const html = live(liveBlock("a", "text", "<p>The first block has these words in it</p>"), liveBlock("z", "accordion", "<h4>A question added later</h4><p>With its answer</p>"));
    const { notes } = map({ a: words("The first block has these words in it") }, { live: html });
    expect(has(notes, "differs", 'has a block this export doesn\'t have, added after it was made: accordion starting "A question added later With its answer"')).toBe(true);
  });

  it("is not used when it isn't this page: less than half the export's blocks are on it", () => {
    const html = live(liveBlock("other", "text", "<p>Some other page entirely</p>"));
    const { notes, inner } = map({ a: words("The first block has these words in it"), b: words("The second one has others") }, { live: html });
    expect(has(notes, "differs", "doesn't look like this export (0 of its 2 blocks are on it), so it was not used")).toBe(true);
    expect(inner.filter((b) => b.type === "RichText")).toHaveLength(2);
  });

  it("says so, and changes nothing, when the live page couldn't be read", () => {
    const { notes, inner } = map({ a: words("The first block has these words in it") }, { live: null });
    expect(has(notes, "approximated", "The live page wasn't compared with the export: the live page couldn't be read")).toBe(true);
    expect(inner.filter((b) => b.type === "RichText")).toHaveLength(1);
  });
});

describe("a button that goes to a checkout, with no live page to compare", () => {
  it("asks for a look at the live page, since the export may be older than it", () => {
    const pay = block("cta", { width: "6", btn_text: "Enroll", btn_action: "/resource_redirect/offers/AbC123" });
    const { notes } = map({ p: pay });
    expect(has(notes, "todo", "1 button goes to a checkout page. An export can be older than the live page")).toBe(true);
    expect(has(notes, "todo", "give the page's address in the import")).toBe(true);
  });

  it("is not said when the live page was read, or when nothing goes to a checkout", () => {
    const pay = block("cta", { width: "6", btn_text: "Enroll", btn_action: "/resource_redirect/offers/AbC123" });
    expect(map({ p: pay }, { live: live(liveBlock("p", "cta", liveButton("p", "Enroll", "/resource_redirect/offers/AbC123"))) }).notes.some((n) => n.text.includes("goes to a checkout"))).toBe(false);
    expect(map({ p: block("cta", { width: "6", btn_text: "Read", btn_action: "https://example.com/read" }) }).notes.some((n) => n.text.includes("checkout"))).toBe(false);
  });
});

describe("emphasis in a heading", () => {
  const headings = (html: string) => map({ t: block("text", { width: "7", text: html }) }).inner.filter((b) => b.type === "Heading").map((b) => b.props.text);

  it("keeps italics and bold on part of a heading as *italic* and **bold**", () => {
    expect(headings("<h2>The program is <em>perfect</em> for <strong>you</strong> if</h2>")).toEqual(["The program is *perfect* for **you** if"]);
    expect(headings("<h3><i>Italic</i> and <b>bold</b> words</h3>")).toEqual(["*Italic* and **bold** words"]);
  });

  it("puts the marks around the words, not the spaces beside them, and joins neighbouring stretches", () => {
    expect(headings("<h2>A <em>perfect </em>start</h2>")).toEqual(["A *perfect* start"]);
    expect(headings("<h2><em>one</em><em> two</em> three</h2>")).toEqual(["*one two* three"]);
    expect(headings("<h2>A <em> </em>gap</h2>")).toEqual(["A gap"]);
  });

  it("reaches through a span, and leaves bold that covers the whole heading out (a heading is bold already)", () => {
    expect(headings('<h2><span style="color: #a64d79;">The <em>one</em> thing</span></h2>')).toEqual(["The *one* thing"]);
    expect(headings("<h2><strong>Imagine this</strong></h2>")).toEqual(["Imagine this"]);
    expect(headings("<h2><span><strong>Imagine <em>this</em></strong></span></h2>")).toEqual(["Imagine *this*"]);
  });

  it("reads bold with an italic word at its start the way it was written (the 180 Program heading)", () => {
    const [text] = headings("<h2>The Program is <strong><em>perfect</em> for you if...</strong></h2>") as string[];
    expect(text).toBe("The Program is ***perfect* for you if...**");
  });

  it("escapes a star that was only a star, and ignores what is not words", () => {
    expect(headings("<h2>5* hotels <em>and</em> a \\ slash</h2>")).toEqual(["5\\* hotels *and* a \\\\ slash"]);
    expect(headings("<h2>Words<script>alert(1)</script><!-- note --><br />more</h2>")).toEqual(["Words more"]);
  });

  it("leaves a heading with no emphasis as it was, and its title and start plain", () => {
    expect(headings("<h1>Write a little, every day</h1>")).toEqual(["Write a little, every day"]);
    const { result } = map({ t: block("text", { width: "7", text: "<h1>The <em>one</em> start</h1>" }) });
    expect(result.start.heading).toBe("The one start");
    expect(result.suggestedTitle).toBe("The one start");
  });
});

describe("a card's border", () => {
  const filled = (over: Record<string, unknown>) => block("text", { width: "7", text: "<p>Words in a card</p>", background_color: "#c7dfdf", border_type: "solid", border_width: "5", border_color: "#333333", ...over });
  const border = (b: Made) => (map({ a: b, plain: block("text", { width: "7", text: "<p>Words next to it</p>" }) }).inner.find((x) => x.type === "Section")?.props.cardBorder);

  it("is a thin line on the card when Kajabi has a visible one, and said", () => {
    expect(border(filled({}))).toBe(true);
    const { notes } = map({ a: filled({}), plain: block("text", { width: "7", text: "<p>Next</p>" }) });
    expect(notes.filter((n) => n.text.includes("A card's border is a thin line")).length).toBe(1);
  });

  it("is not drawn for no border, no colour of its own, or a line that can't be seen on the card", () => {
    expect(border(filled({ border_type: "none" }))).toBe(false);
    expect(border(filled({ border_width: "0" }))).toBe(false);
    expect(border(filled({ border_color: "" }))).toBe(false);
    expect(border(filled({ background_color: "#4d4d4d" }))).toBe(false);
  });

  it("is on a card around the whole section too", () => {
    // Every block of the section has a fill, so the card is the section's own.
    const { top } = map({ a: filled({}) });
    expect(top.find((s) => s.props.card === true)!.props).toMatchObject({ card: true, cardColor: "mist", cardBorder: true });
    expect(map({ a: filled({ border_type: "none" }) }).top.find((s) => s.props.card === true)!.props.cardBorder).toBe(false);
  });
});
