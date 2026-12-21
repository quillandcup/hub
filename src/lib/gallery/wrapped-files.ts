import { buildWrappedFixture, type WrappedFixture } from "./wrapped-fixture";
import { WRAPPED_PERSONAS } from "./wrapped-personas";

/** Where the committed fixtures live, from the repo root. */
export const WRAPPED_FIXTURE_DIR = "src/content/gallery/wrapped";

const HEADER = "// Written by `pnpm gallery:fixtures` from src/lib/gallery/wrapped-personas.ts through the real Wrapped code. Do not edit by hand:\n// change the persona, run the command and review the diff (tests/lib/gallery-wrapped-fixtures.test.ts fails on any difference).\n";

const camel = (id: string) => id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());

/** The text of one fixture's module: JSON-shaped, typed with `satisfies` so a changed prop shape of the story fails `pnpm typecheck`. */
export function fixtureModule(fixture: WrappedFixture): string {
  return `${HEADER}import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";\n\nconst fixture = ${JSON.stringify(fixture, null, 2)} satisfies WrappedFixture;\n\nexport default fixture;\n`;
}

/** The text of the index that lists every fixture, in persona order. */
export function indexModule(ids: readonly string[]): string {
  const imports = ids.map((id) => `import ${camel(id)} from "./${id}";`).join("\n");
  const list = ids.map((id) => `  ${camel(id)},`).join("\n");
  return `${HEADER}import type { WrappedFixture } from "@/lib/gallery/wrapped-fixture";\n${imports}\n\nexport const WRAPPED_FIXTURES: readonly WrappedFixture[] = [\n${list}\n];\n`;
}

/** Every file the fixtures consist of, by name: one per persona, and the index. */
export function wrappedFixtureFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const persona of WRAPPED_PERSONAS) files[`${persona.id}.ts`] = fixtureModule(buildWrappedFixture(persona));
  files["index.ts"] = indexModule(WRAPPED_PERSONAS.map((p) => p.id));
  return files;
}
