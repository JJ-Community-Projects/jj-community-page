// The same string is the DEI channel and the campaign DO's `idFromName`, so the webhook route, oRPC
// procedures and WebSocket upgrade all reach the same object.
export const DONATIONS_CHANNEL_PREFIX = 'donations:'

export const donationsChannel = (campaignId: string) =>
  `${DONATIONS_CHANNEL_PREFIX}${campaignId}`

export function donationReaderCampaignStub(env: Env, campaignId: string) {
  const ns = env.DonationReaderCampaign
  return ns.get(ns.idFromName(donationsChannel(campaignId)))
}

/** Holds the user's campaign list and saved view. */
export const donationReaderUserName = (userId: number) => `user:${userId}`

export function donationReaderUserStub(env: Env, userId: number) {
  const ns = env.DonationReaderUser
  return ns.get(ns.idFromName(donationReaderUserName(userId)))
}
