import { SUPPORT_EMAIL } from "@/lib/config";
import type { LegalSection } from "@/content/legal";

/**
 * What the Code of Conduct (`/code-of-conduct`) says, as data. Moved from the courses site's page in its own words; the
 * date it carries is in `src/app/code-of-conduct/page.tsx`. Edits against the original (all listed in the pull request that
 * moved it): the staff member's name is replaced by "the Quill & Cup team", the named chat channel by "the community chat", "ideas and content strictly confidential" by "other writers' ideas and work confidential", typos fixed, and one closing line pointing to the support address.
 */
export const CODE_OF_CONDUCT_TITLE = "Code of Conduct";

export const CODE_OF_CONDUCT_SECTIONS: readonly LegalSection[] = [
  {
    id: "code-of-conduct",
    title: null,
    blocks: [
      {
        kind: "p",
        text: "As a member of Quill & Cup, you agree to abide by this Code of Conduct. Any violation of these rules will prompt one of the following Enforcement Guidelines: Correction, Warning, Temporary Ban, Permanent Ban.",
      },
      {
        kind: "p",
        text: "The Quill & Cup team has the right to decide on the appropriate action on a case-by-case basis. Depending on the situation, the team may decide that immediate termination of Quill & Cup membership and all benefits related to it would be best for the safety of the Quill & Cup community.",
      },
      {
        kind: "list",
        ordered: true,
        items: [
          "Writers will not engage in self-promotional activities. This includes but is not limited to soliciting business (coaches, services, books), promoting your newsletter, requesting reviews on your books, asking for social media follows, or promoting your social media posts. Sharing overall wins in the community chat is highly encouraged, but do not post links (unless prompted). If you'd like to share a workshop or service that you're providing for the general community, share this information with the Quill & Cup team privately to ask for approval.",
          "Writers will keep other writers' ideas and work confidential. You will not reproduce or plagiarize the work of other writers.",
          "Writers will respect the time of others by showing up to Prickles and other virtual events on time and attending respectfully.",
          "Any gossip, hate speech, or defamation of writers and their work is prohibited.",
        ],
      },
      { kind: "p", text: ["If something here concerns you, write to us at ", { link: `mailto:${SUPPORT_EMAIL}`, text: SUPPORT_EMAIL }, "."] },
    ],
  },
];
