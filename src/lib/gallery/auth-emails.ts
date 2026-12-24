import type { GalleryEntry } from "./entry-types";

/**
 * The emails Supabase Auth sends (sign-in, invitation, password reset, a new address), as the Demo gallery shows them. The HTML is the
 * committed `supabase/templates/<id>.html`, which `pnpm templates:render` generates from `supabase/emails/` and
 * `supabase/config.toml` points each `[auth.email.template.<id>]` at: the gallery reads those same files, so it cannot show an email
 * the project no longer sends. Supabase fills the `{{ .Name }}` placeholders when it sends; here `AUTH_EMAIL_VALUES` does, with invented
 * values. Two tests keep the three in step (`tests/lib/gallery-auth-emails.test.ts`): a template in config.toml has an entry here, and
 * a placeholder a template uses has a value.
 */

/** The template variables Supabase Auth makes available (https://supabase.com/docs/guides/auth/auth-email-templates), each with the value the gallery fills in. */
export const AUTH_EMAIL_VALUES = {
  SiteURL: "https://hub.example.com",
  RedirectTo: "https://hub.example.com/auth/confirm",
  ConfirmationURL: "https://hub.example.com/auth/v1/verify?token=invented-token&type=signup&redirect_to=https://hub.example.com/auth/confirm",
  Token: "482915",
  TokenHash: "invented-token-hash-0123456789",
  Email: "ada@example.com",
  NewEmail: "ada.new@example.com",
  OldEmail: "ada@example.com",
} as const;

export type AuthEmailPlaceholder = keyof typeof AUTH_EMAIL_VALUES;

/** Every `{{ .Name }}` in the text, by name, in the order they appear. */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\{\{\s*\.(\w+)\s*\}\}/g)].map((m) => m[1]);
}

const escapeHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

/** The text with each `{{ .Name }}` replaced by its value, escaped as Supabase's HTML templates escape them; a name the table does not fill is an error, not a gap in the picture. */
export function fillPlaceholders(text: string, escape = true): string {
  return text.replace(/\{\{\s*\.(\w+)\s*\}\}/g, (_, name: string) => {
    if (!(name in AUTH_EMAIL_VALUES)) throw new Error(`The gallery has no value for the placeholder {{ .${name} }}`);
    const value = AUTH_EMAIL_VALUES[name as AuthEmailPlaceholder];
    return escape ? escapeHtml(value) : value;
  });
}

/** The pinned day the gallery draws these emails as of (they carry no date; the viewer shows it as it does for every entry). */
export const AUTH_EMAIL_NOW = "2026-12-28T15:00:00.000Z";

/**
 * One per `[auth.email.template.<id>]` of `supabase/config.toml`. `subject` repeats the subject there (a test fails when they differ),
 * because the gallery cannot read the config file at run time.
 */
export const AUTH_EMAIL_TEMPLATES = [
  { id: "invite", title: "Invitation", subject: "You're invited to join Hedgie Hub", description: "Sent when staff invite someone: the link opens the Hub and sets up the account." },
  { id: "confirmation", title: "Confirm your email", subject: "Confirm your email – Hedgie Hub", description: "Sent to confirm an address when an account is created with a password." },
  { id: "recovery", title: "Reset your password", subject: "Reset your Hedgie Hub password", description: "Sent when a member asks to reset a password." },
  { id: "magic_link", title: "Sign-in link and code", subject: "Hedgie Hub – {{ .Token }} is your verification code", description: "Sent on every sign-in: a one-time link and the code that does the same." },
  { id: "email_change", title: "Confirm a new email address", subject: "Confirm your new email – Hedgie Hub", description: "Sent to the new address when a member changes the email they sign in with." },
] as const;

export type AuthEmailTemplateId = (typeof AUTH_EMAIL_TEMPLATES)[number]["id"];

/** The folder of the entries in the tree. */
export const AUTH_EMAIL_SECTION = "Sign-in and account emails";

/** The gallery entry id for a template (`magic_link` is `auth-email-magic-link`). */
export const authEmailEntryId = (id: string) => `auth-email-${id.replace(/_/g, "-")}`;

/** The template an entry id stands for, or undefined for any other entry. */
export const authEmailOfEntry = (entryId: string) => AUTH_EMAIL_TEMPLATES.find((t) => authEmailEntryId(t.id) === entryId);

/** One entry per template, each with the one version there is. */
export const AUTH_EMAIL_GALLERY_ENTRIES: readonly GalleryEntry[] = AUTH_EMAIL_TEMPLATES.map((t) => ({
  id: authEmailEntryId(t.id),
  section: AUTH_EMAIL_SECTION,
  title: t.title,
  keywords: ["email", "supabase", "auth", "sign in", "login", "account", t.id],
  personaLabel: "Version",
  note: `${t.description} Placeholders such as the link and the code are filled with invented values.`,
  personas: [{ id: "as-sent", label: "As sent", description: t.description, now: AUTH_EMAIL_NOW, steps: [] }],
}));
