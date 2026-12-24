import type { Metadata } from "next";
import PennedPage from "../PennedPage";

export async function generateMetadata({ params }: PageProps<"/penned/[year]">): Promise<Metadata> {
  const { year } = await params;
  return { title: `Your ${year}, Penned`, robots: { index: false } };
}

/** `/penned/<year>`: the year's story. The static `/penned/share` folder wins over this segment. */
export default async function PennedYearPage({ params }: PageProps<"/penned/[year]">) {
  return <PennedPage yearSegment={(await params).year} />;
}
