import { buildPennedFixture, type PennedFixture } from "./penned-fixture";
import { PENNED_PERSONAS } from "./penned-personas";

/** Where the committed fixtures live, from the repo root. */
export const PENNED_FIXTURE_DIR = "src/content/gallery/penned";

const HEADER = "// Written by `pnpm gallery:fixtures` from src/lib/gallery/penned-personas.ts through the real Penned code. Do not edit by hand:\n// change the persona, run the command and review the diff (tests/lib/gallery-penned-fixtures.test.ts fails on any difference).\n";

const camel = (id: string) => id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** The text of one fixture's module: JSON-shaped, typed with `satisfies` so a changed prop shape of the story fails `pnpm typecheck`. */
export function fixtureModule(fixture: PennedFixture): string {
  return `${HEADER}import type { PennedFixture } from "@/lib/gallery/penned-fixture";\n\nconst fixture = ${JSON.stringify(fixture, null, 2)} satisfies PennedFixture;\n\nexport default fixture;\n`;
}

/** The text of the index that lists every fixture, in persona order. */
export function indexModule(ids: readonly string[]): string {
  const imports = ids.map((id) => `import ${camel(id)} from "./${id}";`).join("\n");
  const list = ids.map((id) => `  ${camel(id)},`).join("\n");
  return `${HEADER}import type { PennedFixture } from "@/lib/gallery/penned-fixture";\n${imports}\n\nexport const PENNED_FIXTURES: readonly PennedFixture[] = [\n${list}\n];\n`;
}

/** Every file the fixtures consist of, by name: one per persona, and the index. */
export function pennedFixtureFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const persona of PENNED_PERSONAS) files[`${persona.id}.ts`] = fixtureModule(buildPennedFixture(persona));
  files["index.ts"] = indexModule(PENNED_PERSONAS.map((p) => p.id));
  return files;
}
