import { readFileSync } from "node:fs";
import path from "node:path";
import { AUTH_EMAIL_TEMPLATES, fillPlaceholders, type AuthEmailTemplateId } from "./auth-emails";

/**
 * The email as the project's template file and the placeholder values make it: the subject and the HTML. Reads
 * `supabase/templates/<id>.html`, so it is for the server only (the registry and the viewer must not import it); the frame's route
 * lists those files for the build to ship (`outputFileTracingIncludes` in `next.config.ts`).
 */
export function authEmailView(id: AuthEmailTemplateId): { subject: string; html: string } {
  const template = AUTH_EMAIL_TEMPLATES.find((t) => t.id === id)!;
  const html = fillPlaceholders(readFileSync(path.join(process.cwd(), "supabase", "templates", `${id}.html`), "utf8"));
  return { subject: fillPlaceholders(template.subject, false), html };
}
