import type { Metadata } from "next";
import WrappedPage from "../WrappedPage";

export async function generateMetadata({ params }: PageProps<"/wrapped/[year]">): Promise<Metadata> {
  const { year } = await params;
  return { title: `Your ${year} in review`, robots: { index: false } };
}

/** `/wrapped/<year>`: the year's story. The static `/wrapped/share` folder wins over this segment. */
export default async function WrappedYearPage({ params }: PageProps<"/wrapped/[year]">) {
  return <WrappedPage yearSegment={(await params).year} />;
}
