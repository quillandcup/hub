import Link from "next/link";
import type { LegalSection } from "@/content/legal";
import { RichText, TrustNav, TrustSection, TrustSubheading } from "@/components/trust/Trust";

/**
 * A legal page (Terms & Conditions, Code of Conduct): the same frame as Privacy and Security (back link, title, "Effective"
 * date), then the owner's text as sections. Public: `signedIn` only changes the first link.
 */
export default function LegalDocument({
  title,
  effective,
  sections,
  signedIn,
  showNav = false,
}: {
  title: string;
  /** ISO date (YYYY-MM-DD) of the wording shown. */
  effective: string;
  sections: readonly LegalSection[];
  signedIn: boolean;
  /** An "On this page" list of the sections that have a title. */
  showNav?: boolean;
}) {
  const titled = sections.filter((s): s is LegalSection & { title: string } => s.title !== null);
  return (
    <div className="min-h-screen bg-canvas dark:bg-slate-950">
      <div className="container mx-auto px-6 py-6 max-w-5xl">
        <p className="mb-4 text-sm">
          <Link href={signedIn ? "/dashboard" : "/login"} className="text-plum-700 dark:text-plum-300 underline">
            {signedIn ? "Back to the Hub" : "Sign in to the Hub"}
          </Link>
        </p>
        <h1 className="text-2xl font-bold mb-1">{title}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
          Effective <time dateTime={effective}>{effective}</time>.
        </p>

        {showNav && titled.length > 1 ? <TrustNav links={titled.map((s) => ({ id: s.id, title: s.title }))} /> : null}

        {sections.map((section) => {
          const blocks = section.blocks.map((block, i) => {
            switch (block.kind) {
              case "p":
                return (
                  <p key={i}>
                    <RichText text={block.text} />
                  </p>
                );
              case "subheading":
                return <TrustSubheading key={i}>{block.text}</TrustSubheading>;
              case "list": {
                const List = block.ordered ? "ol" : "ul";
                return (
                  <List key={i} className={`${block.ordered ? "list-decimal" : "list-disc"} pl-5 space-y-1`}>
                    {block.items.map((item, j) => (
                      <li key={j}>
                        <RichText text={item} />
                      </li>
                    ))}
                  </List>
                );
              }
            }
          });
          return section.title ? (
            <TrustSection key={section.id} id={section.id} title={section.title}>
              {blocks}
            </TrustSection>
          ) : (
            <div key={section.id} id={section.id} className="mb-10 space-y-3 text-slate-700 dark:text-slate-300">
              {blocks}
            </div>
          );
        })}
      </div>
    </div>
  );
}
