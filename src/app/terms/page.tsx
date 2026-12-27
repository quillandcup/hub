import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { TERMS_SECTIONS, TERMS_TITLE } from "@/content/terms";
import LegalDocument from "@/components/trust/LegalDocument";

export const metadata: Metadata = {
  title: TERMS_TITLE,
};

/**
 * The date of the wording below: the owner's, from the original page on the courses site, kept as it was when the text moved
 * here. Change it only when the owner changes the text (not for a change of layout).
 */
export const TERMS_EFFECTIVE = "2025-03-04";

/** The terms of using Quill & Cup, public like `/privacy`. The text is data in `src/content/terms.ts`. */
export default async function TermsPage() {
  const user = await getCurrentUser();
  return <LegalDocument title={TERMS_TITLE} effective={TERMS_EFFECTIVE} sections={TERMS_SECTIONS} signedIn={Boolean(user)} showNav />;
}
