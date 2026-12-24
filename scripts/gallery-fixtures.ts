import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NOTIFICATION_FIXTURE_FILE, notificationFixtureModule } from "@/lib/gallery/notification-files";
import { PENNED_FIXTURE_DIR, pennedFixtureFiles } from "@/lib/gallery/penned-files";

/**
 * `pnpm gallery:fixtures`: rewrites the Demo gallery's fixtures from their sources, through the real code. The Penned ones
 * (`src/content/gallery/penned/`) come from the personas in `src/lib/gallery/penned-personas.ts` (`computePenned`, `buildSlides`);
 * the notification ones (`src/content/gallery/notifications.ts`) from `src/lib/gallery/notification-samples.ts` (each kind's own message
 * builder). Touches no database and no network. Review the diff before committing: it shows what members would see change.
 */
const dir = path.resolve(PENNED_FIXTURE_DIR);
mkdirSync(dir, { recursive: true });
const files = pennedFixtureFiles();
// A persona taken out of the list leaves its file behind otherwise.
for (const name of readdirSync(dir)) if (name.endsWith(".ts") && !(name in files)) rmSync(path.join(dir, name));
for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
console.log(`Wrote ${Object.keys(files).length} files to ${PENNED_FIXTURE_DIR}`);

writeFileSync(path.resolve(NOTIFICATION_FIXTURE_FILE), notificationFixtureModule());
console.log(`Wrote ${NOTIFICATION_FIXTURE_FILE}`);
