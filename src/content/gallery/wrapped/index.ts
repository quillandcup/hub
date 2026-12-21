// Written by `pnpm gallery:fixtures` from src/lib/gallery/wrapped-personas.ts through the real Wrapped code. Do not edit by hand:
// change the persona, run the command and review the diff (tests/lib/gallery-wrapped-fixtures.test.ts fails on any difference).
import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";
import bigYear from "./big-year";
import onePrickle from "./one-prickle";
import quietYear from "./quiet-year";
import oneBook from "./one-book";
import fiveAwards from "./five-awards";

export const WRAPPED_FIXTURES: readonly WrappedFixture[] = [
  bigYear,
  onePrickle,
  quietYear,
  oneBook,
  fiveAwards,
];
