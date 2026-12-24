import { DomUtils, parseDocument } from "htmlparser2";
import type { CheckInput, CompatIssue, CompatLimits, FooterExpectations } from "./types";

/**
 * Our own rules for an email going to many people. Each is a small function from what the email is to a list of issues, so
 * each is tested on its own with a passing and a failing example. They read the final render (the editor's HTML with the
 * footer the server adds, and the plain-text part), never the draft.
 */

type Element = ReturnType<typeof DomUtils.getElementsByTagName>[number];

export type RuleContext = {
  input: CheckInput;
  limits: CompatLimits;
  footer: FooterExpectations;
  elements: Element[];
  /** Every declaration of every inline style and `<style>` block: property (lower case) and value. */
  declarations: Array<{ element: Element | null; property: string; value: string }>;
};

export type Rule = (ctx: RuleContext) => CompatIssue[];

const decode = (text: string) => text.replace(/\s+/g, " ").trim();
const textOf = (el: Element) => decode(DomUtils.textContent(el));
const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 3)}…` : text);

function parseDeclarations(css: string) {
  const out: Array<{ property: string; value: string }> = [];
  for (const match of css.matchAll(/([a-zA-Z-]+)\s*:\s*([^;{}]+)/g)) out.push({ property: match[1].toLowerCase(), value: match[2].trim() });
  return out;
}

export function buildContext(input: CheckInput, limits: CompatLimits, footer: FooterExpectations): RuleContext {
  const doc = parseDocument(input.html);
  const elements = DomUtils.findAll(() => true, doc.children) as Element[];
  const declarations: RuleContext["declarations"] = [];
  for (const element of elements) {
    if (element.attribs?.style) for (const d of parseDeclarations(element.attribs.style)) declarations.push({ element, ...d });
    if (element.name === "style") for (const d of parseDeclarations(DomUtils.textContent(element))) declarations.push({ element: null, ...d });
  }
  return { input, limits, footer, elements, declarations };
}

const byName = (ctx: RuleContext, ...names: string[]) => ctx.elements.filter((el) => names.includes(el.name));
const issue = (id: string, severity: CompatIssue["severity"], title: string, detail: string, extra: Partial<CompatIssue> = {}): CompatIssue => ({
  id: `rule:${id}`,
  severity,
  source: "rule",
  title,
  detail,
  clients: [],
  ...extra,
});

/** Gmail cuts an email off near 102 KB and hides the end, which is where the unsubscribe link is. */
export const htmlSize: Rule = ({ input, limits }) => {
  const bytes = new TextEncoder().encode(input.html).length;
  const kb = Math.round(bytes / 1024);
  const limitKb = Math.round(limits.maxHtmlBytes / 1024);
  if (bytes > limits.maxHtmlBytes) {
    return [issue("html-size", "error", "The email is too long for Gmail", `It is about ${kb} KB. Gmail cuts emails off after about 100 KB and hides the rest behind “View entire message”, including the unsubscribe link.`, { clients: ["Gmail"], fix: `Shorten it, use fewer pictures-with-text blocks or split it into two emails. The limit here is ${limitKb} KB.` })];
  }
  if (bytes > limits.warnHtmlBytes) {
    return [issue("html-size", "warning", "The email is getting long for Gmail", `It is about ${kb} KB. Gmail cuts emails off after about 100 KB.`, { clients: ["Gmail"], fix: "Keep an eye on it: a little more and the unsubscribe link could be hidden." })];
  }
  return [];
};

const imageLabel = (el: Element) => short(el.attribs.alt?.trim() || el.attribs.src?.split("/").pop() || "picture");

export const imageAlt: Rule = (ctx) => {
  const missing = byName(ctx, "img").filter((img) => !img.attribs.alt?.trim());
  return missing.map((img) => issue("image-alt", "error", "A picture has no description", "Where pictures are blocked (many apps do this at first) the reader sees an empty box, and screen readers say nothing.", { where: imageLabel(img), fix: "Click the picture and say what it shows." }));
};

export const imageUrl: Rule = (ctx) =>
  byName(ctx, "img")
    .filter((img) => !/^https:\/\/[^\s/]+/i.test(img.attribs.src ?? ""))
    .map((img) => issue("image-url", "error", "A picture does not have a full web address", "Mail apps can only load a picture that has a full https:// address. This one would show as a broken box.", { where: imageLabel(img), fix: "Upload the picture again with the Image button." }));

const hasWidth = (img: Element, ctx: RuleContext) => {
  if (/^\d+%?$/.test((img.attribs.width ?? "").trim())) return true;
  return ctx.declarations.some((d) => d.element === img && d.property === "width" && /^\d+(\.\d+)?(px|%)$/.test(d.value));
};

export const imageWidth: Rule = (ctx) =>
  byName(ctx, "img")
    .filter((img) => !hasWidth(img, ctx))
    .map((img) => issue("image-width", "error", "A picture has no set width", "Outlook for Windows shows a picture at its full size when no width is set, which can stretch the whole email.", { clients: ["Outlook for Windows (classic)"], where: imageLabel(img), fix: "Re-insert the picture with the Image button, which sets the width." }));

export const noRemoteResources: Rule = (ctx) => {
  const found: CompatIssue[] = [];
  for (const link of byName(ctx, "link").filter((el) => /stylesheet/i.test(el.attribs.rel ?? ""))) {
    found.push(issue("remote-stylesheet", "error", "A style sheet is loaded from the web", "Gmail and most other apps never load it, so the email loses its look.", { where: short(link.attribs.href ?? ""), fix: "Remove it." }));
  }
  for (const script of byName(ctx, "script", "iframe", "object", "embed")) {
    found.push(issue("script", "error", `A ${script.name === "script" ? "script" : "embedded page"} is in the email`, "Mail apps remove it, and some treat the email as spam.", { fix: "Remove it." }));
  }
  const imports = byName(ctx, "style").filter((el) => /@import/i.test(DomUtils.textContent(el)));
  if (imports.length > 0) found.push(issue("remote-stylesheet", "error", "A style sheet is loaded from the web", "@import is ignored by Gmail and most other apps.", { fix: "Remove it." }));
  return found;
};

/** Layout the old mail engines (and Outlook's Word engine) cannot draw. */
export const noModernLayout: Rule = ({ declarations }) => {
  const found = new Map<string, CompatIssue>();
  const add = (key: string, title: string, detail: string, clients: string[], fix: string, element: Element | null) => {
    if (!found.has(key)) found.set(key, issue(key, "error", title, detail, { clients, fix, where: element ? short(textOf(element)) || undefined : undefined }));
  };
  for (const { element, property, value } of declarations) {
    const v = value.toLowerCase();
    if (property === "position" && !/^(static|initial|inherit|unset)$/.test(v)) add("layout-position", "Text or pictures placed at an exact spot", "Several mail apps ignore it, so things end up in the wrong place or on top of each other.", ["Gmail", "Outlook"], "Take the placing out and let the blocks follow each other.", element);
    if (property === "display" && /(^|-)(flex|grid)\b/.test(v)) add("layout-flex-grid", "A flexbox or grid layout", "Outlook for Windows and some phone apps ignore it, so boxes pile up or lose their spacing.", ["Outlook for Windows (classic)", "Gmail on Android"], "Use the Columns block instead: it is built the way every mail app understands.", element);
    if (/var\(\s*--/.test(v)) add("layout-css-variable", "Styles that use CSS variables", "Gmail and Outlook ignore them, so colors and sizes disappear.", ["Gmail", "Outlook"], "Set the color or size directly.", element);
    if (/calc\(/.test(v)) add("layout-calc", "Sizes worked out with calc()", "Several mail apps ignore them, so widths and spacing break.", ["Gmail", "Outlook"], "Use a fixed size or a percentage.", element);
    if (property === "float" && v !== "none") add("layout-float", "Text wrapped around a picture", "Outlook ignores it, so the layout breaks.", ["Outlook"], "Use the Columns block.", element);
  }
  return [...found.values()];
};

/** A background picture is not drawn by Outlook for Windows and may be blocked elsewhere, so the text on it needs a color to sit on. */
export const backgroundImageFallback: Rule = (ctx) => {
  const found: CompatIssue[] = [];
  for (const el of ctx.elements) {
    const own = ctx.declarations.filter((d) => d.element === el);
    const usesImage = el.attribs.background || own.some((d) => (d.property === "background-image" || d.property === "background") && /url\(/i.test(d.value));
    if (!usesImage) continue;
    const hasColor = el.attribs.bgcolor || own.some((d) => d.property === "background-color" || (d.property === "background" && /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i.test(d.value)));
    if (!hasColor) found.push(issue("background-image-fallback", "error", "A background picture has no color behind it", "Outlook for Windows does not draw background pictures, and many apps block them at first, so the text on top may be unreadable.", { clients: ["Outlook for Windows (classic)"], where: short(textOf(el)) || undefined, fix: "Give the block a background color that works with the text." }));
  }
  return found;
};

const SAFE_LINK = /^(https?:\/\/[^\s/]+|mailto:[^\s]+)/i;
const isButton = (el: Element) => /(^|\s)(node-)?button(\s|$)/.test(el.attribs.class ?? "");

export const linkTargets: Rule = (ctx) =>
  byName(ctx, "a")
    .filter((a) => (a.attribs.href ?? "").trim() !== "" && !SAFE_LINK.test(a.attribs.href.trim()))
    .map((a) => issue("link-target", "error", "A link goes somewhere mail apps may not open", "Only web (https://) and email (mailto:) addresses work in every mail app. This one may do nothing or be blocked.", { where: short(textOf(a) || a.attribs.href), fix: "Change the link to a full web address." }));

export const noEmptyLinks: Rule = (ctx) =>
  byName(ctx, "a")
    .filter((a) => !isButton(a))
    .flatMap((a) => {
      const href = (a.attribs.href ?? "").trim();
      const label = textOf(a);
      const hasPicture = DomUtils.findAll((e) => e.name === "img", a.children).length > 0;
      const found: CompatIssue[] = [];
      if (!href) found.push(issue("link-empty-address", "error", "A link has no address", "Clicking it does nothing.", { where: short(label) || undefined, fix: "Add the address or remove the link." }));
      if (!label && !hasPicture) found.push(issue("link-empty-text", "error", "A link has nothing to click", "It is invisible to the reader but a spam filter sees it.", { where: short(href), fix: "Remove it or give it text." }));
      return found;
    });

/** A button is a link with words on it: both must be there. */
export const buttonTextAndLink: Rule = (ctx) =>
  byName(ctx, "a")
    .filter(isButton)
    .flatMap((a) => {
      const label = textOf(a);
      const href = (a.attribs.href ?? "").trim();
      const found: CompatIssue[] = [];
      if (!label) found.push(issue("button-text", "error", "A button has no words on it", "It shows as an empty box.", { fix: "Click the button and write what it says." }));
      if (!href) found.push(issue("button-link", "error", "A button does not go anywhere", "Clicking it does nothing.", { where: short(label) || undefined, fix: "Click the button and add its address." }));
      return found;
    });

/** The unsubscribe link and our postal address, in the final render for one person: the law and the spam filters want both. */
export const footerPresent: Rule = ({ input, footer, elements }) => {
  const found: CompatIssue[] = [];
  const links = elements.filter((el) => el.name === "a").map((a) => (a.attribs.href ?? "").trim());
  const htmlText = decode(elements.length ? DomUtils.textContent(parseDocument(input.html)) : "");
  if (!links.some((href) => href.startsWith(footer.unsubscribeUrlPrefix))) found.push(issue("footer-unsubscribe", "error", "The unsubscribe link is missing", "Every marketing email must carry one. Mail apps and the law both expect it.", { fix: "This is added when the email is sent. If you see this, tell the developers." }));
  if (!htmlText.includes(decode(footer.postalAddress))) found.push(issue("footer-address", "error", "The postal address is missing", "Every marketing email must carry one.", { fix: "This is added when the email is sent. If you see this, tell the developers." }));
  if (!input.text.includes(footer.unsubscribeUrlPrefix)) found.push(issue("footer-unsubscribe-text", "error", "The unsubscribe link is missing from the plain-text version", "People who read the plain-text version could not unsubscribe.", { fix: "This is added when the email is sent. If you see this, tell the developers." }));
  return found;
};

export const plainTextPart: Rule = ({ input, elements }) => {
  if (!input.text.trim()) return [issue("text-missing", "error", "There is no plain-text version", "Some people read email as plain text, and a missing one makes spam filters suspicious.", { fix: "Save the email again; if it stays empty, tell the developers." })];
  const missing = [...new Set(elements.filter((el) => el.name === "a").map((a) => (a.attribs.href ?? "").trim()).filter((href) => /^https?:\/\//i.test(href)))].filter((href) => !input.text.includes(href) && !input.text.includes(href.replace(/\/$/, "")));
  if (missing.length === 0) return [];
  return [issue("text-links", "error", `${missing.length === 1 ? "A link is" : `${missing.length} links are`} missing from the plain-text version`, "People reading the plain-text version could not follow it.", { where: short(missing[0]), fix: "Save the email again; if it stays missing, tell the developers." })];
};

const SPAM_PHRASES = ["act now", "100% free", "click here", "risk-free", "no obligation", "you are a winner", "limited time only", "$$$"];

export const subjectRules: Rule = ({ input, limits }) => {
  const subject = input.subject.trim();
  const found: CompatIssue[] = [];
  if (!subject) return [issue("subject-empty", "error", "The email has no subject", "Emails without one go to spam and are rarely opened.", { fix: "Write a subject." })];
  if (subject.length > limits.subjectMaxChars) found.push(issue("subject-length", "error", "The subject is very long", `It is ${subject.length} characters. Phones show about 40 and desktops about 70; the rest is cut off.`, { where: short(subject), fix: "Say it in fewer words." }));
  else if (subject.length > limits.subjectWarnChars) found.push(issue("subject-length", "warning", "The subject may be cut off", `It is ${subject.length} characters. Phones show about 40 and desktops about 70.`, { where: short(subject), fix: "Put the most important words first." }));
  const letters = subject.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 8 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) found.push(issue("subject-caps", "warning", "The subject is in capital letters", "It reads as shouting and spam filters notice it.", { where: short(subject), fix: "Write it the way you would say it." }));
  if ((subject.match(/!/g) ?? []).length >= 2) found.push(issue("subject-exclamation", "warning", "The subject has several exclamation marks", "Spam filters treat this as a warning sign.", { where: short(subject), fix: "Keep one at most." }));
  const phrase = SPAM_PHRASES.find((p) => subject.toLowerCase().includes(p));
  if (phrase) found.push(issue("subject-spam-words", "warning", "The subject has a phrase spam filters dislike", `“${phrase}” is common in spam.`, { where: short(subject), fix: "Try other words." }));
  return found;
};

export const preheaderRules: Rule = ({ input, limits }) => {
  const preheader = input.preheader.trim();
  if (!preheader) return [issue("preheader-empty", "warning", "There is no preview text", "Mail apps will show the first words of the email beside the subject instead, which may be a heading or “View in browser”.", { fix: "Fill in the preview text above the editor." })];
  if (preheader.length > limits.preheaderWarnChars) return [issue("preheader-length", "warning", "The preview text may be cut off", `It is ${preheader.length} characters; most apps show about 90 to 130.`, { where: short(preheader), fix: "Put the important words first." })];
  return [];
};

export const RULES: Rule[] = [
  htmlSize,
  imageAlt,
  imageUrl,
  imageWidth,
  noRemoteResources,
  noModernLayout,
  backgroundImageFallback,
  linkTargets,
  noEmptyLinks,
  buttonTextAndLink,
  footerPresent,
  plainTextPart,
  subjectRules,
  preheaderRules,
];
