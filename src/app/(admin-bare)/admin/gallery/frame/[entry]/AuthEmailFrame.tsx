import { EMAIL_FROM } from "@/lib/config";
import { authEmailView } from "@/lib/gallery/auth-email-view";
import type { AuthEmailTemplateId } from "@/lib/gallery/auth-emails";
import { withStyleNonce } from "@/lib/gallery/notification-views";
import FrameInert from "../FrameInert";
import EmailWindow from "./EmailWindow";

/**
 * A Supabase Auth email as the project sends it (`supabase/templates/<id>.html`, placeholders filled with invented values), in the same
 * mail window the notification emails use. Nothing here reads the database or the clock. The group's label is "1 of 1", as the other
 * frames' are, so the page checks can tell the frame is drawn.
 */
export default function AuthEmailFrame({ id, nonce }: { id: AuthEmailTemplateId; nonce?: string }) {
  const { subject, html } = authEmailView(id);
  return (
    <FrameInert className="flex min-h-dvh justify-center bg-slate-200 p-6 dark:bg-slate-950">
      <div role="group" aria-label="1 of 1" className="flex w-full flex-col items-center gap-3">
        <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Email</p>
        <EmailWindow subject={subject} from={EMAIL_FROM} html={nonce ? withStyleNonce(html, nonce) : html} />
      </div>
    </FrameInert>
  );
}
