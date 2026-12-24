import { buildNotificationFixtures } from "./notification-samples";

/** Where the committed notification fixtures live, from the repo root. */
export const NOTIFICATION_FIXTURE_FILE = "src/content/gallery/notifications.ts";

const HEADER =
  "// Written by `pnpm gallery:fixtures` from src/lib/gallery/notification-samples.ts through each kind's real message builder. Do not edit by hand:\n// change the sample, run the command and review the diff (tests/lib/gallery-notification-fixtures.test.ts fails on any difference).\n";

/**
 * The text of the fixture module: JSON-shaped, typed with `satisfies` so a changed message shape fails `pnpm typecheck`.
 * Kept to one file: a kind's samples are a few messages, and the order is the registry's.
 */
export function notificationFixtureModule(): string {
  return `${HEADER}import type { NotificationFixture } from "@/lib/gallery/notification-samples";\n\nexport const NOTIFICATION_FIXTURES = ${JSON.stringify(buildNotificationFixtures(), null, 2)} satisfies readonly NotificationFixture[];\n`;
}
