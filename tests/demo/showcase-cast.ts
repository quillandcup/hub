/**
 * The showcase cast: invented members that make the demo community look lived in for the admin screens (a
 * hundred people, not fifteen: active members, a few on hiatus, some who left, leads the outreach queue works
 * through). Pure and deterministic (a hash of the member's key decides everything), so a reseed makes the same
 * community and a test can say exactly what comes out. The rows it describes are Bronze (Kajabi) and Local
 * (hiatus, outreach) inputs; the app's own `/api/process/members` turns them into members.
 *
 * Names are invented and every address is example.com. Dates are days before or after today in the org's zone,
 * never frozen.
 */
import { hash01 } from "./attendance";

export type ShowcaseKind = "active" | "hiatus" | "returned" | "cancelled" | "lead";

export interface ShowcaseMember {
  key: string;
  name: string;
  email: string;
  kind: ShowcaseKind;
  /** Days before today the Kajabi contact was created and the first membership began. */
  joinedDaysAgo: number;
  /** A cancelled member's membership ended this many days ago. */
  endedDaysAgo?: number;
  /** A member who cancelled and came back: the first stint ended this many days ago and a new one began this many days ago. */
  resubscribed?: { firstEndedDaysAgo: number; backDaysAgo: number };
  /** A hiatus: began this many days ago, ends this many days from now (negative: already over; null: open-ended). */
  hiatus?: { startedDaysAgo: number; endsInDays: number | null };
  /** Kajabi tags on the contact ("Ideal Hedgie" is what the outreach list reads). */
  tags: string[];
  /** How often they come to a prickle they could attend (0 to 1). */
  rate: number;
  bio: string;
  /** The Instagram handle the outreach queue shows (leads and former members; the queue needs one). */
  instagram?: string;
  /** Outreach: how warm the lead is, and when the team reached out. */
  outreach?: { status: "hot" | "warm" | "cold"; touchedDaysAgo: number[] };
}

/** The tag the outreach page lists (`IDEAL_HEDGIE_TAG` in the outreach page). */
export const IDEAL_HEDGIE_TAG = "Ideal Hedgie";

const FIRST = [
  "Odette", "Bryn", "Calla", "Dahlia", "Elodie", "Freya", "Greta", "Harriet", "Imogen", "Joss",
  "Kestrel", "Lena", "Marigold", "Nora", "Opal", "Pippa", "Quinn", "Rhea", "Saoirse", "Tamsin",
  "Una", "Vera", "Wren", "Xanthe", "Yara", "Zora", "Alma", "Blythe", "Cleo", "Delphine",
  "Esme", "Fiona", "Gwen", "Hana", "Ines", "Jolene", "Kit", "Lark", "Mira", "Nadia",
  "Orla", "Petra", "Rue", "Sunniva", "Thalia", "Ursula", "Vivian", "Winnie", "Yvette", "Zadie",
  "Annika", "Beatrix", "Cecily", "Dara", "Edith", "Faye", "Goldie", "Honor", "Isla", "June",
];

const LAST = [
  "Ashdown", "Bellweather", "Caldwell", "Dunmore", "Everly", "Fairweather", "Gillespie", "Hartley", "Ironside", "Jessamy",
  "Kingsley", "Lockhart", "Marlowe", "Northcott", "Oakhurst", "Pemberton", "Quillfeather", "Rosewood", "Sterling", "Thistlewood",
  "Underhill", "Vance", "Whitlock", "Yarrow", "Zeller", "Aldridge", "Brightwater", "Cobblestone", "Dovetail", "Elmsworth",
  "Foxglove", "Greystone", "Hollowell", "Inkwell", "Juniper-Reed", "Kettleby", "Lindqvist", "Merriweather", "Nightingale", "Orchard",
  "Prewitt", "Quarrington", "Ravenscroft", "Sparrowhawk", "Tamworth", "Upton", "Vesper", "Wetherby", "Yardley", "Zimmerman",
  "Abernathy", "Birchwood", "Crestfield", "Daventry", "Eastlake", "Fenwick", "Garland", "Haverford", "Islington", "Jardine",
];

/** How many of each kind; the order of the cast follows it. */
export const SHOWCASE_COUNTS = { active: 52, hiatus: 4, returned: 2, cancelled: 6, lead: 34 } as const;
/** How many of the leads carry the outreach tag (the rest are plain leads). */
const TAGGED_LEADS = 28;
/** The share of active members who have all but stopped coming, and their rate. */
export const DRIFTED_SHARE = 0.12;
export const DRIFTED_RATE = 0.002;

const BIOS = [
  "Cozy mysteries, strong tea, slow mornings.",
  "Fantasy drafts and too many notebooks.",
  "Writing a memoir one prickle at a time.",
  "Poetry, plus the occasional very long email.",
  "Second draft of a space opera. Send snacks.",
  "Romance writer, deadline optimist.",
  "Picture books after bedtime.",
  "Historical fiction and a mountain of research.",
  "Short stories for the commute.",
  "Finishing a thriller before the year ends.",
];

function pick<T>(list: readonly T[], key: string): T {
  return list[Math.floor(hash01(key) * list.length)];
}

/** Whole days from a 0..1 hash, between `min` and `max` inclusive. */
function days(key: string, min: number, max: number): number {
  return min + Math.floor(hash01(key) * (max - min + 1));
}

/** The kind of the nth showcase member. */
export function kindAt(index: number): ShowcaseKind {
  let offset = index;
  for (const kind of ["active", "hiatus", "returned", "cancelled", "lead"] as const) {
    if (offset < SHOWCASE_COUNTS[kind]) return kind;
    offset -= SHOWCASE_COUNTS[kind];
  }
  throw new Error(`No showcase member at ${index}`);
}

export const SHOWCASE_TOTAL = Object.values(SHOWCASE_COUNTS).reduce((sum, n) => sum + n, 0);

/** A name no one else in the cast has: first names walk the list, last names step by a prime so neighbours never share one. */
function nameAt(index: number): { first: string; last: string } {
  return { first: FIRST[index % FIRST.length], last: LAST[(index * 7 + Math.floor(index / FIRST.length)) % LAST.length] };
}

export function showcaseCast(): ShowcaseMember[] {
  const cast: ShowcaseMember[] = [];
  for (let index = 0; index < SHOWCASE_TOTAL; index++) {
    const { first, last } = nameAt(index);
    const key = `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, "");
    const kind = kindAt(index);
    const within = index - Object.entries(SHOWCASE_COUNTS).slice(0, Object.keys(SHOWCASE_COUNTS).indexOf(kind)).reduce((sum, [, n]) => sum + n, 0);
    const member: ShowcaseMember = {
      key,
      name: `${first} ${last}`,
      email: `${key}@example.com`,
      kind,
      joinedDaysAgo: 0,
      tags: [],
      // Skewed low: a few come to many prickles, most to a handful, and about one in eight has drifted away (the at-risk list).
      rate: kind === "active" ? (hash01(`${key}|drift`) < DRIFTED_SHARE ? DRIFTED_RATE : Math.round((0.03 + hash01(`${key}|rate`) ** 2 * 0.25) * 1000) / 1000) : kind === "lead" || kind === "cancelled" ? 0 : 0.03,
      bio: pick(BIOS, `${key}|bio`),
    };

    if (kind === "active") {
      // A few newcomers (the arrivals the Big Sister queue and the welcome list read), the rest spread over three years.
      member.joinedDaysAgo = within % 9 === 0 ? days(`${key}|new`, 3, 35) : days(`${key}|join`, 45, 1100);
      // Every seventh long-standing member left once and came back.
      if (within % 7 === 3 && member.joinedDaysAgo > 420) {
        const firstEndedDaysAgo = member.joinedDaysAgo - days(`${key}|first`, 120, 220);
        member.resubscribed = { firstEndedDaysAgo, backDaysAgo: Math.max(30, firstEndedDaysAgo - days(`${key}|gap`, 35, 90)) };
      }
    } else if (kind === "hiatus") {
      member.joinedDaysAgo = days(`${key}|join`, 200, 900);
      // Two with a return date to plan for, one far off, one open-ended.
      const ends = [6, 17, 25, null] as const;
      member.hiatus = { startedDaysAgo: days(`${key}|hs`, 12, 40), endsInDays: ends[within % ends.length] };
    } else if (kind === "returned") {
      member.joinedDaysAgo = days(`${key}|join`, 300, 800);
      // Back this week or last: the welcome-back list.
      const ended = [-6, -3][within % 2];
      member.hiatus = { startedDaysAgo: days(`${key}|hs`, 40, 70), endsInDays: ended };
    } else if (kind === "cancelled") {
      member.endedDaysAgo = days(`${key}|end`, 30, 300);
      member.joinedDaysAgo = member.endedDaysAgo + days(`${key}|join`, 90, 600);
      if (within % 2 === 0) member.tags = [IDEAL_HEDGIE_TAG];
    } else {
      member.joinedDaysAgo = days(`${key}|join`, 4, 160);
      if (within < TAGGED_LEADS) {
        member.tags = [IDEAL_HEDGIE_TAG];
        const status = within < 3 ? "hot" : within < 10 ? "warm" : "cold";
        const touches = status === "cold" ? (within % 2 === 0 ? [] : [days(`${key}|t0`, 8, 40)]) : [days(`${key}|t0`, 1, 6), days(`${key}|t1`, 9, 30)];
        member.outreach = { status, touchedDaysAgo: touches.sort((a, b) => a - b) };
      }
    }
    if (kind === "lead" || kind === "cancelled") member.instagram = `${first}.${last}.writes`.toLowerCase().replace(/[^a-z.]/g, "");
    cast.push(member);
  }
  return cast;
}

/** Today's outreach count the page shows (touches today): how many of the first leads were also reached today. */
export const OUTREACH_TOUCHES_TODAY = 7;

/** The people who host the round-the-clock prickles: the profile's regular hosts, then established members of the cast who come often. */
export function hostPool(cast: ShowcaseMember[] = showcaseCast(), count = 10): string[] {
  const regulars = ["Hazel Hosting", "Julia Sample", "Rosa Demo", "Willa Placeholder", "Aria Fictional", "Sadie Sample", "Juniper Test", "Thea Mockup"];
  const more = cast.filter((m) => m.kind === "active" && m.joinedDaysAgo > 200 && m.rate > 0.08).slice(0, count).map((m) => m.name);
  return [...regulars, ...more];
}
