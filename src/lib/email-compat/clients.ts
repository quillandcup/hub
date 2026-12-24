/**
 * The mail apps the check runs against (ids are the `caniemail` package's) and the names staff see. A group is named
 * ("Gmail") when every app in it is affected, so a list reads "Gmail, Outlook for Windows" and not eleven entries.
 */
export const CLIENT_LABELS: Record<string, string> = {
  "gmail.desktop-webmail": "Gmail on the web",
  "gmail.android": "Gmail on Android",
  "gmail.ios": "Gmail on iPhone",
  "gmail.mobile-webmail": "Gmail in a phone browser",
  "apple-mail.macos": "Apple Mail on Mac",
  "apple-mail.ios": "Apple Mail on iPhone",
  "outlook.windows": "Outlook for Windows (classic)",
  "outlook.windows-mail": "Mail for Windows",
  "outlook.outlook-com": "Outlook.com and new Outlook",
  "outlook.macos": "Outlook for Mac",
  "outlook.android": "Outlook on Android",
  "outlook.ios": "Outlook on iPhone",
  "yahoo.desktop-webmail": "Yahoo on the web",
  "yahoo.android": "Yahoo on Android",
  "yahoo.ios": "Yahoo on iPhone",
  "samsung-email.android": "Samsung Email",
};

export const CHECKED_CLIENTS = Object.keys(CLIENT_LABELS);

const GROUPS: Array<{ label: string; prefix: string }> = [
  { label: "Gmail", prefix: "gmail." },
  { label: "Apple Mail", prefix: "apple-mail." },
  { label: "Outlook", prefix: "outlook." },
  { label: "Yahoo", prefix: "yahoo." },
];

/** Names for a set of client ids: a whole group by its name, the rest one by one. */
export function describeClients(ids: Iterable<string>): string[] {
  const set = new Set(ids);
  const names: string[] = [];
  for (const group of GROUPS) {
    const all = CHECKED_CLIENTS.filter((id) => id.startsWith(group.prefix));
    const hit = all.filter((id) => set.has(id));
    if (hit.length === all.length) names.push(group.label);
    else names.push(...hit.map((id) => CLIENT_LABELS[id]));
  }
  if (set.has("samsung-email.android")) names.push(CLIENT_LABELS["samsung-email.android"]);
  return names;
}
