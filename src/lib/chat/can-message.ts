/**
 * Whether the signed-in member may start a direct message: never in sudo (read-only). Direct messages are
 * the member's own Slack DMs, for every member. One rule for the profile's Message button and the
 * chat sidebar's New message picker.
 */
export function canStartDirectMessage(identity: { isSudo: boolean }): boolean {
  return !identity.isSudo;
}
