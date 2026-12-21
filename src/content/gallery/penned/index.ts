// Written by `pnpm gallery:fixtures` from src/lib/gallery/penned-personas.ts through the real Penned code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-penned-fixtures.test.ts fails on any difference).
import type { PennedFixture } from "@/lib/gallery/penned-fixture";
import bigYear from "./big-year";
import onePrickle from "./one-prickle";
import quietYear from "./quiet-year";
import oneBook from "./one-book";
import fiveAwards from "./five-awards";

export const PENNED_FIXTURES: readonly PennedFixture[] = [
  bigYear,
  onePrickle,
  quietYear,
  oneBook,
  fiveAwards,
];
