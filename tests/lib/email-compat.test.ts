// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Editor, Extension } from "@tiptap/core";
import { composeReactEmail } from "@react-email/editor/core";
import { BROADCAST } from "@/lib/config";
import { broadcastExtensions, starterContent } from "@/components/email-editor/extensions";
import { checkEmail, contentHash, LINTER_VERSION } from "@/lib/email-compat";
import { describeClients } from "@/lib/email-compat/clients";
import { INBOX_CHECKLIST, parseChecklist, toggleTick, untickedLabels } from "@/lib/email-compat/checklist";
import { CANIEMAIL_VERSION, excerptAt, lintForClients } from "@/lib/email-compat/linter";
import {
  backgroundImageFallback,
  buildContext,
  buttonTextAndLink,
  footerPresent,
  htmlSize,
  imageAlt,
  imageUrl,
  imageWidth,
  linkTargets,
  noEmptyLinks,
  noModernLayout,
  noRemoteResources,
  plainTextPart,
  preheaderRules,
  subjectRules,
  type Rule,
} from "@/lib/email-compat/rules";
import { checkStructure } from "@/lib/email-compat/structure";
import type { CheckInput } from "@/lib/email-compat/types";

// Fake content only: example.com and "Ada Example".
const FOOTER = { unsubscribeUrlPrefix: "https://hub.example.com/unsubscribe", postalAddress: "1 Example Street, Faketown" };
const GOOD_BODY =
  '<p>Hello Ada</p><img src="https://example.com/a.png" alt="A cup of tea" width="300" style="width:300px"/>' +
  '<a class="node-button button" href="https://example.com/join">Come back</a>' +
  `<a href="${FOOTER.unsubscribeUrlPrefix}?t=x">Unsubscribe</a><p>${FOOTER.postalAddress}</p>`;
const GOOD: CheckInput = {
  subject: "We saved you a seat",
  preheader: "A short note from the team",
  html: `<html lang="en"><head><title>x</title></head><body>${GOOD_BODY}</body></html>`,
  text: `Hello Ada\n\nCome back https://example.com/join\n\nUnsubscribe ${FOOTER.unsubscribeUrlPrefix}?t=x\n${FOOTER.postalAddress}`,
};

const run = (rule: Rule, change: Partial<CheckInput> = {}) => {
  const input = { ...GOOD, ...change };
  return rule(buildContext(input, BROADCAST.compat, FOOTER));
};
const withBody = (body: string) => ({ html: `<html><body>${body}</body></html>` });
const ids = (issues: Array<{ id: string }>) => issues.map((i) => i.id);

describe("each of our rules passes a good email", () => {
  it.each([
    ["htmlSize", htmlSize],
    ["imageAlt", imageAlt],
    ["imageUrl", imageUrl],
    ["imageWidth", imageWidth],
    ["noRemoteResources", noRemoteResources],
    ["noModernLayout", noModernLayout],
    ["backgroundImageFallback", backgroundImageFallback],
    ["linkTargets", linkTargets],
    ["noEmptyLinks", noEmptyLinks],
    ["buttonTextAndLink", buttonTextAndLink],
    ["footerPresent", footerPresent],
    ["plainTextPart", plainTextPart],
    ["subjectRules", subjectRules],
    ["preheaderRules", preheaderRules],
  ])("%s", (_name, rule) => {
    expect(run(rule)).toEqual([]);
  });
});

describe("html size (Gmail clips near 102 KB)", () => {
  const sized = (bytes: number) => ({ html: `<html><body>${"x".repeat(bytes)}</body></html>` });
  it("is an error over the configured limit, with the limit coming from config and below Gmail's", () => {
    expect(BROADCAST.compat.maxHtmlBytes).toBeLessThan(102_400);
    expect(run(htmlSize, sized(BROADCAST.compat.maxHtmlBytes))).toMatchObject([{ id: "rule:html-size", severity: "error" }]);
  });
  it("is a warning between the two limits", () => {
    expect(run(htmlSize, sized(BROADCAST.compat.warnHtmlBytes + 100))).toMatchObject([{ id: "rule:html-size", severity: "warning" }]);
  });
  it("counts bytes, not characters", () => {
    const characters = Math.ceil(BROADCAST.compat.maxHtmlBytes / 3) + 10;
    expect(run(htmlSize, { html: "€".repeat(characters) })).toMatchObject([{ severity: "error" }]);
  });
});

describe("pictures", () => {
  it("every picture needs a description", () => {
    expect(ids(run(imageAlt, withBody('<img src="https://example.com/a.png" width="10">')))).toEqual(["rule:image-alt"]);
    expect(ids(run(imageAlt, withBody('<img src="https://example.com/a.png" alt="  " width="10">')))).toEqual(["rule:image-alt"]);
  });
  it("needs a full https address", () => {
    for (const src of ["/a.png", "http://example.com/a.png", "data:image/png;base64,AAAA", "cid:logo", ""]) {
      expect(ids(run(imageUrl, withBody(`<img src="${src}" alt="x" width="10">`)))).toEqual(["rule:image-url"]);
    }
  });
  it("needs a set width, as an attribute or in the style", () => {
    expect(ids(run(imageWidth, withBody('<img src="https://example.com/a.png" alt="x">')))).toEqual(["rule:image-width"]);
    expect(run(imageWidth, withBody('<img src="https://example.com/a.png" alt="x" style="width:200px">'))).toEqual([]);
    expect(run(imageWidth, withBody('<img src="https://example.com/a.png" alt="x" width="100%">'))).toEqual([]);
  });
});

describe("no remote style sheets or scripts", () => {
  it.each([
    ["a linked style sheet", '<link rel="stylesheet" href="https://example.com/a.css">'],
    ["a script", "<script>alert(1)</script>"],
    ["an iframe", '<iframe src="https://example.com"></iframe>'],
    ["an @import", '<style>@import url("https://example.com/a.css");</style>'],
  ])("refuses %s", (_label, markup) => {
    expect(run(noRemoteResources, withBody(markup))[0]).toMatchObject({ severity: "error", source: "rule" });
  });
});

describe("no layout the old mail engines cannot draw", () => {
  it.each([
    ["flexbox", "display:flex", "rule:layout-flex-grid"],
    ["inline flex", "display:inline-flex", "rule:layout-flex-grid"],
    ["grid", "display:grid", "rule:layout-flex-grid"],
    ["position", "position:absolute", "rule:layout-position"],
    ["a CSS variable", "color:var(--brand)", "rule:layout-css-variable"],
    ["calc()", "width:calc(100% - 20px)", "rule:layout-calc"],
    ["float", "float:left", "rule:layout-float"],
  ])("refuses %s in an inline style", (_label, style, id) => {
    expect(ids(run(noModernLayout, withBody(`<div style="${style}">Hi</div>`)))).toEqual([id]);
  });
  it("reads a style block too, and reports each kind once", () => {
    expect(ids(run(noModernLayout, withBody("<style>.a{display:flex}.b{display:flex}</style><p>Hi</p>")))).toEqual(["rule:layout-flex-grid"]);
  });
  it("allows what is fine: inline-block, static, relative-free layout", () => {
    expect(run(noModernLayout, withBody('<a style="display:inline-block;position:static;max-width:100%">Hi</a>'))).toEqual([]);
  });
});

describe("background pictures need a color behind them", () => {
  it("fails without one and passes with one", () => {
    expect(ids(run(backgroundImageFallback, withBody('<div style="background-image:url(https://example.com/a.png)">Hi</div>')))).toEqual(["rule:background-image-fallback"]);
    expect(ids(run(backgroundImageFallback, withBody('<table background="https://example.com/a.png"><tr><td>Hi</td></tr></table>')))).toEqual(["rule:background-image-fallback"]);
    expect(run(backgroundImageFallback, withBody('<div style="background-image:url(https://example.com/a.png);background-color:#eee">Hi</div>'))).toEqual([]);
    expect(run(backgroundImageFallback, withBody('<div style="background:#eee url(https://example.com/a.png)">Hi</div>'))).toEqual([]);
    expect(run(backgroundImageFallback, withBody('<td background="https://example.com/a.png" bgcolor="#eeeeee">Hi</td>'))).toEqual([]);
  });
});

describe("links", () => {
  it("only web and email addresses", () => {
    for (const href of ["javascript:alert(1)", "/relative", "tel:+10000000000", "ftp://example.com", "data:text/html,hi"]) {
      expect(ids(run(linkTargets, withBody(`<a href="${href}">Hi</a>`)))).toEqual(["rule:link-target"]);
    }
    expect(run(linkTargets, withBody('<a href="mailto:team@example.com">Write</a><a href="http://example.com">Old</a>'))).toEqual([]);
  });
  it("an empty address or nothing to click is an error, a picture is something to click", () => {
    expect(ids(run(noEmptyLinks, withBody('<a href="">Hi</a>')))).toEqual(["rule:link-empty-address"]);
    expect(ids(run(noEmptyLinks, withBody('<a href="https://example.com"> </a>')))).toEqual(["rule:link-empty-text"]);
    expect(run(noEmptyLinks, withBody('<a href="https://example.com"><img src="https://example.com/a.png" alt="x" width="9"></a>'))).toEqual([]);
  });
  it("a button needs its words and its address", () => {
    expect(ids(run(buttonTextAndLink, withBody('<a class="node-button button" href="https://example.com"></a>')))).toEqual(["rule:button-text"]);
    expect(ids(run(buttonTextAndLink, withBody('<a class="node-button button">Go</a>')))).toEqual(["rule:button-link"]);
  });
});

describe("the footer of the final render", () => {
  it("needs the unsubscribe link and the postal address in the HTML and the unsubscribe link in the text", () => {
    expect(ids(run(footerPresent, withBody("<p>Hello</p>")))).toEqual(["rule:footer-unsubscribe", "rule:footer-address"]);
    expect(ids(run(footerPresent, { text: "Hello" }))).toEqual(["rule:footer-unsubscribe-text"]);
  });
  it("finds an address written with entities", () => {
    expect(run(footerPresent, withBody(`<a href="${FOOTER.unsubscribeUrlPrefix}?t=1">u</a><p>1 Example Street, &#70;aketown</p>`))).toEqual([]);
  });
});

describe("the plain-text part", () => {
  it("must be there and not empty", () => {
    expect(ids(run(plainTextPart, { text: "  \n" }))).toEqual(["rule:text-missing"]);
  });
  it("must carry the same links", () => {
    expect(ids(run(plainTextPart, { text: "Hello Ada. Come back." }))).toEqual(["rule:text-links"]);
    expect(run(plainTextPart, { text: GOOD.text.replace("https://example.com/join", "https://example.com/join/") })).toEqual([]);
  });
});

describe("subject and preview text", () => {
  const subject = (value: string) => run(subjectRules, { subject: value });
  it("an empty subject is an error", () => {
    expect(subject("  ")).toMatchObject([{ id: "rule:subject-empty", severity: "error" }]);
  });
  it("a long one is a warning, a very long one an error, by config", () => {
    expect(subject("x".repeat(BROADCAST.compat.subjectWarnChars + 1))).toMatchObject([{ id: "rule:subject-length", severity: "warning" }]);
    expect(subject("x".repeat(BROADCAST.compat.subjectMaxChars + 1))).toMatchObject([{ id: "rule:subject-length", severity: "error" }]);
  });
  it("shouting, several exclamation marks and spam phrases are warnings", () => {
    expect(ids(subject("COME BACK TO US TODAY"))).toEqual(["rule:subject-caps"]);
    expect(ids(subject("We saved you a seat!!"))).toEqual(["rule:subject-exclamation"]);
    expect(ids(subject("Act now and join us"))).toEqual(["rule:subject-spam-words"]);
    expect(subject("Come back to the table!")).toEqual([]);
    expect(subject("FAQ")).toEqual([]);
  });
  it("missing preview text and very long preview text are warnings", () => {
    expect(run(preheaderRules, { preheader: "" })).toMatchObject([{ id: "rule:preheader-empty", severity: "warning" }]);
    expect(run(preheaderRules, { preheader: "x".repeat(BROADCAST.compat.preheaderWarnChars + 1) })).toMatchObject([{ id: "rule:preheader-length" }]);
  });
});

describe("mail-app support (caniemail)", () => {
  const badFlex = '<html><body><div style="display:flex;gap:4px"><p>One</p><p>Two</p></div></body></html>';
  it("flags flexbox as an error for Outlook for Windows, in plain words, with where it is", () => {
    const flex = lintForClients(badFlex).find((i) => i.id === "client:display:flex");
    expect(flex).toMatchObject({ severity: "error", source: "client-support", title: expect.stringContaining("flexbox") });
    expect(flex?.clients).toContain("Outlook for Windows (classic)");
    expect(flex?.fix).toContain("Columns");
    expect(flex?.where).toContain("One");
  });
  it("flags a linked style sheet as an error for Gmail", () => {
    const link = lintForClients('<html><head><link rel="stylesheet" href="https://example.com/a.css"></head><body><p>Hi</p></body></html>').find((i) => i.id === "client:<link> element");
    expect(link).toMatchObject({ severity: "error" });
    expect(link?.clients).toContain("Gmail");
  });
  it("warns, not errors, about what only changes the look, and unknown features", () => {
    const issues = lintForClients('<html><body><p style="box-shadow:0 0 2px #000;writing-mode:vertical-rl">Hi</p></body></html>');
    expect(issues.find((i) => i.id === "client:box-shadow")).toMatchObject({ severity: "warning" });
    expect(issues.every((i) => i.severity === "warning")).toBe(true);
  });
  it("leaves out what every email has", () => {
    expect(lintForClients('<html><body style="background-color:#fff"><div style="display:none;opacity:0">p</div><a href="https://example.com" target="_blank" style="border-radius:4px;box-sizing:border-box">x</a></body></html>')).toEqual([]);
  });
  it("is the same every time", () => {
    expect(lintForClients(badFlex)).toEqual(lintForClients(badFlex));
  });
  it("names whole families, and single apps otherwise", () => {
    expect(describeClients(["gmail.desktop-webmail", "gmail.android", "gmail.ios", "gmail.mobile-webmail"])).toEqual(["Gmail"]);
    expect(describeClients(["outlook.windows"])).toEqual(["Outlook for Windows (classic)"]);
  });
  it("finds the words near a position, without hidden characters", () => {
    const html = "<p>one</p>\n<p>two​</p>";
    expect(excerptAt(html, 2, 1, 2, 12)).toBe("two");
    expect(excerptAt("<br>", 1, 1, 1, 5)).toBeUndefined();
  });
  it("is pinned: the constant matches the installed package and the data date is known", () => {
    const installed = JSON.parse(readFileSync("node_modules/caniemail/package.json", "utf8")).version;
    expect(CANIEMAIL_VERSION).toBe(installed);
    expect(JSON.parse(readFileSync("package.json", "utf8")).dependencies.caniemail).toBe(installed);
    expect(LINTER_VERSION).toMatch(/^caniemail \d+\.\d+\.\d+, data of \d{4}-\d{2}-\d{2}$/);
  });
});

describe("markup check (html-validate)", () => {
  it("passes table-based email markup with legacy attributes", async () => {
    expect(await checkStructure('<html lang="en"><body><table align="center" width="600" cellpadding="0" bgcolor="#fff"><tr><td valign="top">Hi</td></tr></table></body></html>')).toEqual([]);
  });
  it("reports a link inside a link and an unclosed tag, once per kind", async () => {
    const issues = await checkStructure('<html lang="en"><body><a href="https://example.com/a"><a href="https://example.com/b">x</a></a><span>never closed</body></html>');
    expect(ids(issues)).toEqual(["structure:close-order", "structure:element-permitted-content"]);
    expect(issues.every((i) => i.severity === "warning" && i.source === "structure")).toBe(true);
  });
});

describe("the whole check", () => {
  const options = { footer: FOOTER, limits: BROADCAST.compat, hash: "h1", now: new Date("2026-12-28T15:00:00Z") };

  it("passes a good email with no issues, and records when, with what data and for which content", async () => {
    expect(await checkEmail(GOOD, options)).toEqual({ hash: "h1", checkedAt: "2026-12-28T15:00:00.000Z", dataVersion: LINTER_VERSION, errors: 0, warnings: 0, issues: [] });
  });

  it("lists errors before warnings and counts them", async () => {
    const check = await checkEmail({ ...GOOD, subject: "COME BACK TO US TODAY", ...withBody('<div style="display:flex">Hi</div>') }, options);
    expect(check.errors).toBeGreaterThan(0);
    expect(check.warnings).toBeGreaterThan(0);
    const severities = check.issues.map((i) => i.severity);
    expect(severities).toEqual([...severities].sort((a) => (a === "error" ? -1 : 1)));
  });

  it("produces no errors for what the editor itself writes: the starter email and a picture", async () => {
    const editor = new Editor({ extensions: broadcastExtensions(Extension.create({ name: "imageStandIn" })), content: starterContent("https://example.com/come-back") });
    const { unformattedHtml, text } = await composeReactEmail({ editor, preview: "A short note", pretty: false });
    const footer = `<div><a href="${FOOTER.unsubscribeUrlPrefix}?t=x">Unsubscribe</a><p>${FOOTER.postalAddress}</p></div>`;
    const check = await checkEmail(
      { subject: "We saved you a seat", preheader: "A short note", html: unformattedHtml.replace("</body>", `${footer}</body>`), text: `${text}\n${FOOTER.unsubscribeUrlPrefix}?t=x ${FOOTER.postalAddress}` },
      options,
    );
    expect(check.issues.filter((i) => i.severity === "error")).toEqual([]);
    editor.destroy();
  });

  it("hashes the content and the checker's version, so any change makes a stored result stale", () => {
    const parts = { subject: "a", preheader: "b", html: "<p>c</p>", text: "d" };
    expect(contentHash(parts)).toBe(contentHash({ ...parts }));
    for (const key of ["subject", "preheader", "html", "text"] as const) expect(contentHash({ ...parts, [key]: "changed" })).not.toBe(contentHash(parts));
    expect(contentHash(parts)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("the real-inbox checklist", () => {
  const t1 = new Date("2026-12-28T15:00:00Z");
  it("ticks with who and when, one entry per app, and unticks", () => {
    let ticks = toggleTick([], "gmail-web", true, "ada@example.com", t1);
    ticks = toggleTick(ticks, "gmail-web", true, "bo@example.com", t1);
    expect(ticks).toEqual([{ id: "gmail-web", by: "bo@example.com", at: t1.toISOString() }]);
    expect(toggleTick(ticks, "gmail-web", false, "ada@example.com", t1)).toEqual([]);
  });
  it("lists what is not ticked yet", () => {
    const ticks = toggleTick([], "apple-mail-mac", true, "ada@example.com", t1);
    expect(untickedLabels(ticks)).toHaveLength(INBOX_CHECKLIST.length - 1);
    expect(untickedLabels(ticks).join()).not.toContain("Apple Mail on Mac");
  });
  it("reads stored JSON defensively", () => {
    expect(parseChecklist(null)).toEqual([]);
    expect(parseChecklist([{ id: "gmail-web", by: "a", at: "b" }, { id: "nope", by: "a", at: "b" }, null, { id: "gmail-app" }])).toEqual([{ id: "gmail-web", by: "a", at: "b" }]);
  });
});
