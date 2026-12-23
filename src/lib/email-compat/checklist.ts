/**
 * The look-in-a-real-inbox pass no tool can do. Staff tick each app they opened a test in; the ticks are saved on the draft with who and
 * when, so the record of what was eyeballed before a send is not in anyone's head. It never blocks a send.
 */
export const INBOX_CHECKLIST = [
  { id: "gmail-web", label: "Gmail on the web, light and dark" },
  { id: "gmail-app", label: "Gmail app on a phone, light and dark" },
  { id: "apple-mail-iphone", label: "Apple Mail on iPhone, light and dark" },
  { id: "apple-mail-mac", label: "Apple Mail on Mac, light and dark" },
  { id: "outlook-windows", label: "Outlook for Windows (the desktop program), if you have it" },
  { id: "outlook-web-or-app", label: "Outlook.com or the Outlook phone app" },
] as const;

export type ChecklistId = (typeof INBOX_CHECKLIST)[number]["id"];

/** One ticked app: who ticked it (the name shown to staff) and when. */
export type ChecklistTick = { id: ChecklistId; by: string; at: string };

export const isChecklistId = (value: unknown): value is ChecklistId => INBOX_CHECKLIST.some((item) => item.id === value);

/** Reads what the database holds, dropping anything that is not a tick of a known app. */
export function parseChecklist(value: unknown): ChecklistTick[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const e = entry as Partial<ChecklistTick> | null;
    return e && isChecklistId(e.id) && typeof e.by === "string" && typeof e.at === "string" ? [{ id: e.id, by: e.by, at: e.at }] : [];
  });
}

/** Ticks `id` on or off, keeping one entry per app. */
export function toggleTick(ticks: ChecklistTick[], id: ChecklistId, on: boolean, by: string, at: Date): ChecklistTick[] {
  const rest = ticks.filter((t) => t.id !== id);
  return on ? [...rest, { id, by, at: at.toISOString() }] : rest;
}

/** The labels of the apps not ticked yet, for the send confirmation. */
export const untickedLabels = (ticks: ChecklistTick[]) => INBOX_CHECKLIST.filter((item) => !ticks.some((t) => t.id === item.id)).map((item) => item.label);
