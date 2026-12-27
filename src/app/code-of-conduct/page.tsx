import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
import { CODE_OF_CONDUCT_SECTIONS, CODE_OF_CONDUCT_TITLE } from "@/content/code-of-conduct";
import LegalDocument from "@/components/trust/LegalDocument";

export const metadata: Metadata = {
  title: CODE_OF_CONDUCT_TITLE,
};

/**
 * The date of the wording below: the owner's, from the original page on the courses site, kept as it was when the text moved
 * here. Change it only when the owner changes the text (not for a change of layout).
 */
export const CODE_OF_CONDUCT_EFFECTIVE = "2022-11-05";

/** The community's rules, public like `/privacy`. The text is data in `src/content/code-of-conduct.ts`. */
export default async function CodeOfConductPage() {
  const user = await getCurrentUser();
  return <LegalDocument title={CODE_OF_CONDUCT_TITLE} effective={CODE_OF_CONDUCT_EFFECTIVE} sections={CODE_OF_CONDUCT_SECTIONS} signedIn={Boolean(user)} />;
}
