import { redirect } from "next/navigation";
import { clock } from "@/lib/clock";
import { defaultPennedYear } from "@/lib/penned";

/** `/penned` opens the default year's page: the year just ending (July to December) or the one that just ended (January to June). */
export default function PennedIndexPage() {
  redirect(`/penned/${defaultPennedYear(new Date(clock.now()))}`);
}
