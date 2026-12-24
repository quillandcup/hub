/**
 * The Demo gallery's Supabase Auth emails and the project they mirror: every template `supabase/config.toml` declares has a gallery entry
 * with its subject, and every placeholder a template or subject uses has an invented value, so the gallery cannot show an email the
 * project no longer sends or leave a `{{ .Name }}` in the picture.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { authEmailView } from "@/lib/gallery/auth-email-view";
import {
  AUTH_EMAIL_GALLERY_ENTRIES,
  AUTH_EMAIL_SECTION,
  AUTH_EMAIL_TEMPLATES,
  AUTH_EMAIL_VALUES,
  authEmailEntryId,
  authEmailOfEntry,
  fillPlaceholders,
  placeholdersIn,
} from "@/lib/gallery/auth-emails";
import { GALLERY_ENTRIES } from "@/lib/gallery/registry";

const root = path.resolve(__dirname, "../..");
const config = readFileSync(path.join(root, "supabase/config.toml"), "utf8");

/** The `[auth.email.template.<id>]` tables of config.toml, with their subject and content path. */
function configTemplates(): { id: string; subject: string; contentPath: string }[] {
  return [...config.matchAll(/^\[auth\.email\.template\.(\w+)\]\n((?:(?!\[).*\n?)*)/gm)].map((m) => ({
    id: m[1],
    subject: /^subject\s*=\s*"(.*)"/m.exec(m[2])?.[1] ?? "",
    contentPath: /^content_path\s*=\s*"(.*)"/m.exec(m[2])?.[1] ?? "",
  }));
}

describe("the Supabase Auth emails in the gallery", () => {
  it("has an entry for every template config.toml declares, with its subject, and none for a template that is gone", () => {
    const declared = configTemplates();
    expect(declared.length).toBeGreaterThan(0);
    for (const t of declared) {
      const entry = AUTH_EMAIL_TEMPLATES.find((e) => e.id === t.id);
      expect(entry, `config.toml declares [auth.email.template.${t.id}] but the gallery has no entry: add it to AUTH_EMAIL_TEMPLATES in src/lib/gallery/auth-emails.ts`).toBeDefined();
      expect(entry!.subject, `${t.id}: subject differs from config.toml`).toBe(t.subject);
      expect(t.contentPath).toBe(`./supabase/templates/${t.id}.html`);
    }
    expect(AUTH_EMAIL_TEMPLATES.map((t) => t.id).sort()).toEqual(declared.map((t) => t.id).sort());
  });

  it("is in the registry, one entry per template, in its own folder", () => {
    expect(AUTH_EMAIL_GALLERY_ENTRIES).toHaveLength(AUTH_EMAIL_TEMPLATES.length);
    for (const entry of AUTH_EMAIL_GALLERY_ENTRIES) {
      expect(GALLERY_ENTRIES).toContain(entry);
      expect(entry.section).toBe(AUTH_EMAIL_SECTION);
      expect(entry.personas).toHaveLength(1);
      expect(authEmailOfEntry(entry.id)).toBeDefined();
    }
    expect(authEmailEntryId("magic_link")).toBe("auth-email-magic-link");
    expect(authEmailOfEntry("penned")).toBeUndefined();
  });

  it("fills every placeholder a template or its subject uses, and leaves none behind", () => {
    const files = readdirSync(path.join(root, "supabase/templates")).filter((f) => f.endsWith(".html"));
    expect(files.sort()).toEqual(AUTH_EMAIL_TEMPLATES.map((t) => `${t.id}.html`).sort());
    for (const t of AUTH_EMAIL_TEMPLATES) {
      const html = readFileSync(path.join(root, "supabase/templates", `${t.id}.html`), "utf8");
      for (const name of [...placeholdersIn(html), ...placeholdersIn(t.subject)]) {
        expect(Object.keys(AUTH_EMAIL_VALUES), `${t.id} uses {{ .${name} }}: give it an invented value in AUTH_EMAIL_VALUES`).toContain(name);
      }
      const view = authEmailView(t.id);
      expect(view.html).not.toContain("{{");
      expect(view.subject).not.toContain("{{");
      expect(view.html.length).toBeGreaterThan(1000);
    }
  });

  it("puts the invented values in the email, the code in the subject, and escapes what an HTML template would", () => {
    const magic = authEmailView("magic_link");
    expect(magic.subject).toBe(`Hedgie Hub – ${AUTH_EMAIL_VALUES.Token} is your verification code`);
    expect(magic.html).toContain(AUTH_EMAIL_VALUES.Token);
    expect(magic.html).toContain(`${AUTH_EMAIL_VALUES.RedirectTo}?token_hash=${AUTH_EMAIL_VALUES.TokenHash}`);
    const confirmation = authEmailView("confirmation");
    expect(confirmation.html).toContain(AUTH_EMAIL_VALUES.ConfirmationURL.replace(/&/g, "&amp;"));
    expect(fillPlaceholders("{{ .ConfirmationURL }}", false)).toBe(AUTH_EMAIL_VALUES.ConfirmationURL);
  });

  it("uses only invented values (addresses at example.com)", () => {
    for (const value of Object.values(AUTH_EMAIL_VALUES)) expect(value).not.toMatch(/quillandcup/i);
    expect(AUTH_EMAIL_VALUES.Email).toMatch(/@example\.com$/);
    expect(AUTH_EMAIL_VALUES.NewEmail).toMatch(/@example\.com$/);
  });

  it("refuses a placeholder it has no value for, so a gap is never drawn as if it were the email", () => {
    expect(() => fillPlaceholders("Hello {{ .Nobody }}")).toThrow("{{ .Nobody }}");
    expect(placeholdersIn("{{ .Token }} and {{.Email}}")).toEqual(["Token", "Email"]);
  });
});
