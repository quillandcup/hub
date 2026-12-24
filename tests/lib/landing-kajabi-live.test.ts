import { describe, expect, it } from "vitest";
import { liveHref, readLivePage } from "@/lib/landing/kajabi-live";

/** A made-up public page in the shape Kajabi writes: ids on sections and blocks, settings ids on what the export names. */
const PAGE = `<!doctype html><html><head><title>Example</title><script>var block = "block-nope";</script></head><body>
<header id="section-header"><div id="block-h1" class="header__block"><a class="logo" href="/"><img class="logo__image" alt="Header Logo" kjb-settings-id="sections_header_blocks_h1_settings_logo" src="https://cdn.example.test/logo.png" /></a></div></header>
<div id="section-s1" data-section-id="s1">
  <div id="block-b1" class="block-type--cta col-12"><a class="btn btn--solid" href="https://www.kajabi.example.test/resource_redirect/landing_pages/42/" kjb-settings-id="sections_s1_blocks_b1_settings_btn_background_color" role="button">
    Join   the
    waitlist!
  </a></div>
  <div id="block-b2" class="block-type--pricing"><h4>Plan One</h4><p>Words &amp; more</p>
    <a class="btn" href="/pay-in-full" kjb-settings-id="sections_s1_blocks_b2_settings_btn_background_color">Pay in full</a>
    <a class="btn secondary" href="/plan">Payment plan</a>
    <a class="btn" href="/in-the-words">A link in the words</a>
    <style>.x { color: red }</style><script>var more = 1</script>
  </div>
  <div id="block-b3" class="block-type--form"><form action="https://www.kajabi.example.test/forms/777/form_submissions" method="post">
    <input type="hidden" name="authenticity_token" value="x" /><input type="text" name="website_url" style="display: none;" placeholder="Skip this field" />
    <input type="text" name="form_submission[name]" required="required" placeholder="Name" />
    <input type="email" name="form_submission[email]" required placeholder="Email" />
    <input type="text" name="form_submission[custom_1]" placeholder="Instagram Handle" />
    <input type="hidden" name="form_submission[landing_page_id]" value="9" />
    <textarea name="form_submission[custom_2]" placeholder="Anything else"></textarea>
    <button type="submit">Join</button></form></div>
</div>
<div id="section-empty" data-section-id="empty"></div>
<form action="/forms/not-a-number/form_submissions"><input name="form_submission[name]" /></form>
<div id="block-../bad" class="x">bad key</div>
</body></html>`;

describe("readLivePage", () => {
  const page = readLivePage(PAGE)!;

  it("finds the sections and the blocks in each, and a section with nothing in it", () => {
    expect(page.sections).toEqual({ header: ["h1"], s1: ["b1", "b2", "b3"], empty: [] });
    expect(Object.keys(page.blocks).sort()).toEqual(["b1", "b2", "b3", "h1"]);
  });

  it("reads a block's kind and its first words, and the words it shows without code or styles", () => {
    expect(page.blocks.b2.kind).toBe("pricing");
    expect(page.blocks.b2.snippet).toBe("Plan One Words & more Pay in full Payment plan A link in the words");
    expect([...page.blocks.b2.words]).toEqual(expect.arrayContaining(["plan", "words", "more", "pay", "full"]));
    expect(page.blocks.b2.words.has("color")).toBe(false);
    expect(page.blocks.b2.words.has("more1")).toBe(false);
    expect(page.blocks.b1.snippet).toBe("Join the waitlist!");
  });

  it("reads a block's buttons with their labels, addresses and role", () => {
    expect(page.blocks.b1.buttons).toEqual([{ label: "Join the waitlist!", href: "https://www.kajabi.example.test/resource_redirect/landing_pages/42/", role: "primary" }]);
    expect(page.blocks.b2.buttons.map((b) => [b.label, b.role])).toEqual([["Pay in full", "primary"], ["Payment plan", "secondary"], ["A link in the words", "body"]]);
  });

  it("reads the form by its id, with the fields a visitor fills in and not the hidden ones or the spam trap", () => {
    expect(page.forms).toEqual({
      "777": [
        { name: "name", placeholder: "Name", type: "text", required: true },
        { name: "email", placeholder: "Email", type: "email", required: true },
        { name: "custom_1", placeholder: "Instagram Handle", type: "text", required: false },
        { name: "custom_2", placeholder: "Anything else", type: "textarea", required: false },
      ],
    });
  });

  it("reads the header logo by the block that holds it", () => {
    expect(page.logos).toEqual({ h1: { src: "https://cdn.example.test/logo.png", alt: "Header Logo" } });
  });

  it("ignores ids that aren't a key Kajabi writes, and a form whose address has no number", () => {
    expect(page.blocks["../bad"]).toBeUndefined();
    expect(Object.keys(page.forms)).toEqual(["777"]);
  });

  it("is null for HTML that isn't a Kajabi page", () => {
    expect(readLivePage("<html><body><p>Not found</p></body></html>")).toBeNull();
    expect(readLivePage("")).toBeNull();
  });

  it("stops reading a page with an absurd number of elements instead of running on", () => {
    const huge = `<div id="block-a">${"<i>x</i>".repeat(250_000)}</div><div id="block-late">late</div>`;
    const read = readLivePage(huge)!;
    expect(read.blocks.a).toBeDefined();
    expect(read.blocks.late).toBeUndefined();
  });
});

describe("liveHref", () => {
  it("makes an address on the site a path, so the page's and the export's compare equal", () => {
    expect(liveHref("https://www.kajabi.example.test/pay/", "kajabi.example.test")).toBe("/pay");
    expect(liveHref("/pay", "www.kajabi.example.test")).toBe("/pay");
    expect(liveHref("https://kajabi.example.test/pay?x=1#top", "www.kajabi.example.test")).toBe("/pay?x=1#top");
    expect(liveHref("/#section-two", "kajabi.example.test")).toBe("#section-two");
    expect(liveHref("#section-two", "kajabi.example.test")).toBe("#section-two");
    expect(liveHref("/", "kajabi.example.test")).toBe("/");
  });

  it("leaves another site's address whole", () => {
    expect(liveHref("https://other.example.com/x", "kajabi.example.test")).toBe("https://other.example.com/x");
  });

  it("gives back what it can't read", () => {
    expect(liveHref("https://", "kajabi.example.test")).toBe("https://");
  });
});
