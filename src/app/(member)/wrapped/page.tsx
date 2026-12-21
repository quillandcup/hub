import { redirect } from "next/navigation";
import { clock } from "@/lib/clock";
import { defaultWrappedYear } from "@/lib/wrapped";

/** `/wrapped` opens the default year's page: the year just ending (July to December) or the one that just ended (January to June). */
export default function WrappedIndexPage() {
  redirect(`/wrapped/${defaultWrappedYear(new Date(clock.now()))}`);
}
