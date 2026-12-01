export const BREAKS_BASE_PATH = "/admin/insights/breaks";
export const BREAKS_TITLE = "Breaks & Returns";
export const BREAKS_TAB_IDS = ["cancellations", "hiatuses"] as const;
export type BreaksTab = (typeof BREAKS_TAB_IDS)[number];
export const BREAKS_TAB_LABELS: Record<BreaksTab, string> = {
  cancellations: "Cancellations",
  hiatuses: "Hiatuses",
};
