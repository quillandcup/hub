import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { WRAPPED_FIXTURE_DIR, wrappedFixtureFiles } from "@/lib/gallery/wrapped-files";

/**
 * `pnpm gallery:fixtures`: rewrites the Demo gallery's Wrapped fixtures (`src/content/gallery/wrapped/`) from the personas in
 * `src/lib/gallery/wrapped-personas.ts`, through the real Wrapped code (`computeWrapped`, `buildSlides`). Touches no database and no
 * network. Review the diff before committing: it shows what members would see change.
 */
const dir = path.resolve(WRAPPED_FIXTURE_DIR);
mkdirSync(dir, { recursive: true });
const files = wrappedFixtureFiles();
// A persona taken out of the list leaves its file behind otherwise.
for (const name of readdirSync(dir)) if (name.endsWith(".ts") && !(name in files)) rmSync(path.join(dir, name));
for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
console.log(`Wrote ${Object.keys(files).length} files to ${WRAPPED_FIXTURE_DIR}`);
