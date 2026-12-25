import type { Repos } from "@/lib/data/repos";
import { CHANNEL_ADAPTERS, type ChannelId } from "./index";

/** The channels whose address can be missing for an ordinary member. In the Hub always reaches them; Browser is a device the member turns on, so nothing is "missing". */
const CHECKED_CHANNELS = ["slack", "email"] as const satisfies readonly ChannelId[];

export type CheckedChannel = (typeof CHECKED_CHANNELS)[number];

/**
 * The channels with no address for this member right now, using the same resolvers the notifier
 * sends with (so the page says "can't reach you" exactly when a send would be skipped). A resolver
 * that fails says nothing: an unknown is not reported as unreachable.
 */
export async function unreachableChannels(repos: Repos, memberId: string): Promise<CheckedChannel[]> {
  const results = await Promise.all(
    CHECKED_CHANNELS.map(async (channel) => {
      try {
        const addresses = await CHANNEL_ADAPTERS[channel].resolveAddresses(repos, [memberId]);
        return addresses.has(memberId) ? null : channel;
      } catch (error) {
        console.error("[notifications] Checking channel reach failed", { member: memberId, channel, error });
        return null;
      }
    })
  );
  return results.filter((c): c is CheckedChannel => c !== null);
}
