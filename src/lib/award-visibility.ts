import type { Visibility } from "@/lib/writing-visibility";

/**
 * Who can see an award a member recorded (`member_awards.visibility`), in the words of the control on each award in My Awards
 * (`VisibilityControl`: lock = only me, house = other members, globe = anyone). The same three levels and the same default as a
 * book. An award at the globe is one the member has said may be published.
 */

/** What each level means for an award, as one plain sentence (the start of the control's hint). */
export const AWARD_LEVEL_LINES: Record<Visibility, string> = {
  private: "Only you can see this award.",
  community: "Other members can see this award on your profile.",
  public: "You are happy for this award to be shared with everyone, not just members.",
};

/** What a click does from each level: where it goes next. */
const AWARD_CLICK_LINES: Record<Visibility, string> = {
  private: "Click to hide it from everyone but you.",
  community: "Click to show it to other members only.",
  public: "Click to share it with everyone.",
};

/** The hint on the control: the level the award is at, and what a click moves it to (`next`). */
export function describeAwardLevel(visibility: Visibility, next: Visibility): string {
  return `${AWARD_LEVEL_LINES[visibility]} ${AWARD_CLICK_LINES[next]}`;
}
