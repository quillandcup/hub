import { KAJABI_CARDS_URL, KAJABI_LOGIN_URL, ROOT_HOST, SUPPORT_EMAIL } from "@/lib/config";
import type { LegalSection } from "@/content/legal";
import type { RichPart } from "@/lib/trust-text";

/**
 * What the Terms & Conditions (`/terms`) say, as data. Moved from the courses site's page in the owner's own words and
 * order, typos included; the date they carry is in `src/app/terms/page.tsx`. Legal wording is the owner's to change.
 * The only differences from the original (all listed in the pull request that moved it, with the sentence before and after):
 * - the sign-in address is the courses site's login (billing and accounts are still there) and the support address comes from the config instead of being typed in, "visit <account address>" reads "visit your subscription and payment page" (a link to the courses site's card page), and the two
 *   mentions of the privacy policy are links to `/privacy`;
 * - the governing law reads "the State of Tennessee, United States" (it said "Netherlands"), and the site is defined as the root host "and its subdomains";
 * - typos fixed (missing space after "Cup,", "hold" for "held", "amen ... it's" for "amend ... its", "to or so" for "to do so", "log on" for "logs on", "who post" for "who posts", "subjected to" for "subject to", "is rising" for "is arising", "in section titled" for "in the section titled");
 * - the cookies sentence no longer says visitors "agreed to use cookies" (it says cookies are used as the Privacy Policy describes), "Comments" is defined and the license excludes the member's own writing, the link-request paragraph points at the support address (no "paragraph 2", no "2-3 weeks"), and the free trial's "7 days" reads "the length shown when you sign up";
 * - "update all billing information" (Credit Card Payments) is a link to the courses site's card page;
 * - "Crazy Egg Website" (left over from the template the text was made from) reads "Quill & Cup Website".
 */
export const TERMS_TITLE = "Terms & Conditions";

// Billing and accounts are still on the courses site (Kajabi), so the sign-in link is its login, not the Hub's, until they move.
const loginLink = { link: KAJABI_LOGIN_URL, text: KAJABI_LOGIN_URL } as const;
// The courses site's card page: where a member updates the card Kajabi bills and views and manages subscriptions and payment plans (the owner confirmed it; like the sign-in, it stays there until billing moves).
const planLink = { link: KAJABI_CARDS_URL, text: "your subscription and payment page" } as const;
const cardsLink = { link: KAJABI_CARDS_URL, text: "update all billing information" } as const;
const privacyLink = { link: "/privacy", text: "Privacy Policy" } as const;

const viewPlan = (site: string): readonly RichPart[] => [`visit ${site}, login at `, loginLink, " and visit ", planLink, " after logging in."];

export const TERMS_SECTIONS: readonly LegalSection[] = [
  {
    id: "welcome",
    title: null,
    blocks: [
      { kind: "p", text: "Welcome to Quill & Cup!" },
      { kind: "p", text: `These terms and conditions outline the rules and regulations for the use of Quill & Cup's Website, located at ${ROOT_HOST} and its subdomains.` },
      {
        kind: "p",
        text: `By accessing this website (${ROOT_HOST} and its subdomains) we assume you accept these terms and conditions. Do not continue to use Quill & Cup if you do not agree to take all of the terms and conditions stated on this page.`,
      },
      {
        kind: "p",
        text: "The following terminology applies to these Terms and Conditions, Privacy Statement and Disclaimer Notice and all Agreements: \"Client\", \"You\" and \"Your\" refers to you, the person logs on this website and compliant to the Company’s terms and conditions. \"The Company\", \"Ourselves\", \"We\", \"Our\" and \"Us\", refers to our Company. \"Party\", \"Parties\", or \"Us\", refers to both the Client and ourselves. All terms refer to the offer, acceptance and consideration of payment necessary to undertake the process of our assistance to the Client in the most appropriate manner for the express purpose of meeting the Client’s needs in respect of provision of the Company’s stated services, in accordance with and subject to, prevailing law of the State of Tennessee, United States. Any use of the above terminology or other words in the singular, plural, capitalization and/or he/she or they, are taken as interchangeable and therefore as referring to same.",
      },
    ],
  },
  {
    id: "fees",
    title: "Fees",
    blocks: [
      { kind: "subheading", text: "Subscription Terms" },
      {
        kind: "p",
        text: [
          "Quill & Cup offers a range of subscription plans. As an express condition of your use of and access to Our services, you agree to pay all fees applicable to your subscription plan (your \"Plan\"), any other fees for additional services you may purchase, and any applicable taxes in connection with your use. To view the specific details of your Plan, including pricing information and the purchase date, ",
          ...viewPlan("the Quill & Cup Website"),
        ],
      },
      { kind: "subheading", text: "Changes in Fees" },
      {
        kind: "p",
        text: "We may, upon any notice required by applicable law, change the fees for any of Our services at any time or require new fees or charges. Such changes will be effective immediately upon posting on Our Website; provided, however, that such fee changes will be effective only as to prospective orders (including renewals) accepted by Quill & Cup after the effective date of such change. Please be aware that any discounts applicable to previous subscriptions may not apply to renewed subscriptions.",
      },
      { kind: "subheading", text: "Payment of Fees" },
      {
        kind: "p",
        text: [
          "Your Plan, which may start with a Free Trial Period (described below), will renew automatically and continue month-to-month or year-to-year (depending on your Plan) unless and until you cancel your Plan or we terminate it, in each case pursuant to the terms of this Agreement. You must cancel your Plan before it renews in order to avoid fees due under the next billing cycle. To view the specific details of your Plan, including the commencement date of your next renewal period, ",
          ...viewPlan("the Quill & Cup Website"),
          " We will bill the fees due under your Plan to the credit card you provide to us during registration (or to a different credit card if you change your payment information). You acknowledge that the amount billed for each renewal period may vary due to promotional offers, changes in your Plan, and changes in applicable taxes, and you authorize us to bill you the corresponding amounts.",
        ],
      },
      {
        kind: "p",
        text: "We reserve the right to deactivate your access for failure to pay applicable fees as described in this Agreement. Unless otherwise stated, all fees are stated in U.S. Dollars.",
      },
      { kind: "subheading", text: "Credit Card Payments" },
      {
        kind: "p",
        text: [
          "All fees for your Plan will be billed to your credit card. You authorize the card issuer to pay any amounts described herein and in your Plan and authorize us (or a billing agent acting on our behalf) to continue charging all such amounts to your credit card account until you or we cancel or terminate your Plan as provided herein or these amounts are paid in full, whichever is later. You must provide current, complete and accurate billing and credit card information. You must promptly ",
          cardsLink,
          " (such as billing address, card number and expiration date) to keep your account current, complete and accurate, and you must promptly notify Quill & Cup if your credit card is lost or stolen, or if you become aware of a potential breach of security (such as an unauthorized disclosure or use of your username or password). You authorize us to obtain updated or replacement expiration dates for your credit card in the event that the credit card you provided us expires. We reserve the right to charge any renewal card issued to you as a replacement. If payment is not received from your credit card issuer, you agree to pay all amounts due upon demand. You agree to pay all costs of collection, including attorney's fees and costs, on any outstanding balance. In certain instances, the issuer of your credit card may charge you a foreign transaction fee or related charges, which you will be responsible to pay. Please check with your bank and credit card issuer for details.",
        ],
      },
      { kind: "subheading", text: "Payment Terms, Refunds, and Upgrade and Downgrade Terms" },
      {
        kind: "p",
        text: "The fees for your Plan are billed in advance, are non-refundable, and automatically renew on a monthly or annual basis, as specified in your Plan. No refunds or credits will be provided for partial months of Our services, upgrades/downgrades, or for months unused with an open account.",
      },
      {
        kind: "p",
        text: "If you downgrade your Plan level, your credit card will automatically be charged the new rate beginning with your next billing cycle. Downgrading your Plan may cause the loss of account content, features, or capacity. Quill & Cup does not accept any liability for such loss.",
      },
      {
        kind: "p",
        text: "If you upgrade your Plan level, your credit card will immediately be charged a pro-rated amount reflecting the increased rate, and you will be charged the full amount of the new rate beginning with your next billing cycle.",
      },
      { kind: "p", text: "Any discounts applied to a previous subscription may not apply to a renewed subscription, including to any automatic renewals." },
      { kind: "subheading", text: "Account Cancellation" },
      {
        kind: "p",
        text: ["The only valid method for canceling your Plan is via an email to ", { link: `mailto:${SUPPORT_EMAIL}`, text: SUPPORT_EMAIL }, "."],
      },
      {
        kind: "p",
        text: "If you cancel your Plan before the end of your current pre-paid period, you will not be charged again for your Plan beginning with the next billing cycle. If you cancel your Plan, you will lose all access, upon the expiration of your current pre-paid period, to the Service and any data or information stored in your account. If you cancel your Plan during a Free Trial Period, effective upon such cancellation, you will immediately lose all access to Our services and any data or information stored in your account.",
      },
      { kind: "subheading", text: "Free Trial Period" },
      {
        kind: "p",
        text: "Quill & Cup may offer, during the registration process, a one-time free trial period during which you can try out the Service for the length shown when you sign up without pre-paying in advance (\"Free Trial Period\").",
      },
      {
        kind: "p",
        text: "If you participate in a Free Trial Period, you must cancel the Service by the end of the Free Trial Period to avoid incurring any charges. If you do not cancel the Service before the Free Trial Period expires, you authorize us to charge your credit card the full cost of your Plan, as described to you during the registration process. Your Plan will then automatically renew and continue month-to-month or year-to-year (depending on your Plan), unless and until you cancel your Plan or we terminate it. You will not receive a notice from Quill & Cup that your Free Trial Period is about to end or has ended.",
      },
      {
        kind: "p",
        text: "In some instances, the available balance or credit limit on the credit card provided during the registration process may be reduced to reflect the pre-authorization of certain de minimis charges related to your Plan; however, no charges will be made against your credit card unless you do not cancel prior to the end of your Free Trial Period.",
      },
      {
        kind: "p",
        text: "You may cancel your Plan at any time during the Free Trial Period by following the steps described in the section titled Account Cancellation. Upon cancelling your account, you will immediately lose all access to the Service and any data or information stored within your account.",
      },
      { kind: "p", text: "Quill & Cup reserves the right to modify, cancel and/or limit the Free Trial Period offer at any time." },
    ],
  },
  {
    id: "cookies",
    title: "Cookies",
    blocks: [
      { kind: "p", text: ["We employ the use of cookies, as described in the Quill & Cup's ", privacyLink, "."] },
      {
        kind: "p",
        text: "Most interactive websites use cookies to let us retrieve the user’s details for each visit. Cookies are used by our website to enable the functionality of certain areas to make it easier for people visiting our website. Some of our affiliate/advertising partners may also use cookies.",
      },
    ],
  },
  {
    id: "license",
    title: "License",
    blocks: [
      {
        kind: "p",
        text: "Unless otherwise stated, Quill & Cup and/or its licensors own the intellectual property rights for all material on Quill & Cup. All intellectual property rights are reserved. You may access this from Quill & Cup for your own personal use subject to restrictions set in these terms and conditions.",
      },
      { kind: "p", text: "You must not:" },
      {
        kind: "list",
        items: [
          "Republish material from Quill & Cup",
          "Sell, rent or sub-license material from Quill & Cup",
          "Reproduce, duplicate or copy material from Quill & Cup",
          "Redistribute content from Quill & Cup",
        ],
      },
      {
        kind: "p",
        text: [
          "This Agreement shall begin on the date hereof. Our Terms and Conditions were created with the help of the ",
          { link: "https://www.termsandconditionsgenerator.com/", text: "Free Terms and Conditions Generator" },
          ".",
        ],
      },
      {
        kind: "p",
        text: "Parts of this website offer an opportunity for users to post and exchange opinions and information in certain areas of the website. In these Terms, “Comments” means what you post in our chats, discussion areas and comment sections. Quill & Cup does not filter, edit, publish or review Comments prior to their presence on the website. Comments do not reflect the views and opinions of Quill & Cup, its agents and/or affiliates. Comments reflect the views and opinions of the person who posts their views and opinions. To the extent permitted by applicable laws, Quill & Cup shall not be liable for the Comments or for any liability, damages or expenses caused and/or suffered as a result of any use of and/or posting of and/or appearance of the Comments on this website.",
      },
      {
        kind: "p",
        text: "Quill & Cup reserves the right to monitor all Comments and to remove any Comments which can be considered inappropriate, offensive or causes breach of these Terms and Conditions.",
      },
      { kind: "p", text: "You warrant and represent that:" },
      {
        kind: "list",
        items: [
          "You are entitled to post the Comments on our website and have all necessary licenses and consents to do so;",
          "The Comments do not invade any intellectual property right, including without limitation copyright, patent or trademark of any third party;",
          "The Comments do not contain any defamatory, libelous, offensive, indecent or otherwise unlawful material which is an invasion of privacy",
          "The Comments will not be used to solicit or promote business or custom or present commercial activities or unlawful activity.",
        ],
      },
      {
        kind: "p",
        text: "You hereby grant Quill & Cup a non-exclusive license to use, reproduce, edit and authorize others to use, reproduce and edit any of your Comments in any and all forms, formats or media. This license does not cover your own writing, such as your projects, goals and books, which stay yours.",
      },
    ],
  },
  {
    id: "hyperlinking",
    title: "Hyperlinking to our Content",
    blocks: [
      { kind: "p", text: "The following organizations may link to our Website without prior written approval:" },
      {
        kind: "list",
        items: [
          "Government agencies;",
          "Search engines;",
          "News organizations;",
          "Online directory distributors may link to our Website in the same manner as they hyperlink to the Websites of other listed businesses; and",
          "System wide Accredited Businesses except soliciting non-profit organizations, charity shopping malls, and charity fundraising groups which may not hyperlink to our Web site.",
        ],
      },
      {
        kind: "p",
        text: "These organizations may link to our home page, to publications or to other Website information so long as the link: (a) is not in any way deceptive; (b) does not falsely imply sponsorship, endorsement or approval of the linking party and its products and/or services; and (c) fits within the context of the linking party’s site.",
      },
      { kind: "p", text: "We may consider and approve other link requests from the following types of organizations:" },
      {
        kind: "list",
        items: [
          "commonly-known consumer and/or business information sources;",
          "dot.com community sites;",
          "associations or other groups representing charities;",
          "online directory distributors;",
          "internet portals;",
          "accounting, law and consulting firms; and",
          "educational institutions and trade associations.",
        ],
      },
      {
        kind: "p",
        text: "We will approve link requests from these organizations if we decide that: (a) the link would not make us look unfavorably to ourselves or to our accredited businesses; (b) the organization does not have any negative records with us; (c) the benefit to us from the visibility of the hyperlink compensates the absence of Quill & Cup; and (d) the link is in the context of general resource information.",
      },
      {
        kind: "p",
        text: "These organizations may link to our home page so long as the link: (a) is not in any way deceptive; (b) does not falsely imply sponsorship, endorsement or approval of the linking party and its products or services; and (c) fits within the context of the linking party’s site.",
      },
      {
        kind: "p",
        text: [
          "If you are one of the organizations listed above and are interested in linking to our website, you must inform us by sending an e-mail to ",
          { link: `mailto:${SUPPORT_EMAIL}`, text: SUPPORT_EMAIL },
          ". Please include your name, your organization name, contact information as well as the URL of your site, a list of any URLs from which you intend to link to our Website, and a list of the URLs on our site to which you would like to link.",
        ],
      },
      { kind: "p", text: "Approved organizations may hyperlink to our Website as follows:" },
      {
        kind: "list",
        items: [
          "By use of our corporate name; or",
          "By use of the uniform resource locator being linked to; or",
          "By use of any other description of our Website being linked to that makes sense within the context and format of content on the linking party’s site.",
        ],
      },
      { kind: "p", text: "No use of Quill & Cup's logo or other artwork will be allowed for linking absent a trademark license agreement." },
    ],
  },
  {
    id: "iframes",
    title: "iFrames",
    blocks: [
      {
        kind: "p",
        text: "Without prior approval and written permission, you may not create frames around our Webpages that alter in any way the visual presentation or appearance of our Website.",
      },
    ],
  },
  {
    id: "content-liability",
    title: "Content Liability",
    blocks: [
      {
        kind: "p",
        text: "We shall not be held responsible for any content that appears on your Website. You agree to protect and defend us against all claims that is arising on your Website. No link(s) should appear on any Website that may be interpreted as libelous, obscene or criminal, or which infringes, otherwise violates, or advocates the infringement or other violation of, any third party rights.",
      },
    ],
  },
  {
    id: "your-privacy",
    title: "Your Privacy",
    blocks: [{ kind: "p", text: ["Please read ", privacyLink] }],
  },
  {
    id: "reservation-of-rights",
    title: "Reservation of Rights",
    blocks: [
      {
        kind: "p",
        text: "We reserve the right to request that you remove all links or any particular link to our Website. You approve to immediately remove all links to our Website upon request. We also reserve the right to amend these terms and conditions and its linking policy at any time. By continuously linking to our Website, you agree to be bound to and follow these linking terms and conditions.",
      },
    ],
  },
  {
    id: "removal-of-links",
    title: "Removal of links from our website",
    blocks: [
      {
        kind: "p",
        text: "If you find any link on our Website that is offensive for any reason, you are free to contact and inform us any moment. We will consider requests to remove links but we are not obligated to do so or to respond to you directly.",
      },
      {
        kind: "p",
        text: "We do not ensure that the information on this website is correct, we do not warrant its completeness or accuracy; nor do we promise to ensure that the website remains available or that the material on the website is kept up to date.",
      },
    ],
  },
  {
    id: "disclaimer",
    title: "Disclaimer",
    blocks: [
      {
        kind: "p",
        text: "To the maximum extent permitted by applicable law, we exclude all representations, warranties and conditions relating to our website and the use of this website. Nothing in this disclaimer will:",
      },
      {
        kind: "list",
        items: [
          "limit or exclude our or your liability for death or personal injury;",
          "limit or exclude our or your liability for fraud or fraudulent misrepresentation;",
          "limit any of our or your liabilities in any way that is not permitted under applicable law; or",
          "exclude any of our or your liabilities that may not be excluded under applicable law.",
        ],
      },
      {
        kind: "p",
        text: "The limitations and prohibitions of liability set in this Section and elsewhere in this disclaimer: (a) are subject to the preceding paragraph; and (b) govern all liabilities arising under the disclaimer, including liabilities arising in contract, in tort and for breach of statutory duty.",
      },
      {
        kind: "p",
        text: "As long as the website and the information and services on the website are provided free of charge, we will not be liable for any loss or damage of any nature.",
      },
    ],
  },
];
