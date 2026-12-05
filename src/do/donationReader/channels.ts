// One campaign's donation reader channel. The same string is the DEI channel and the name of the
// campaign's Durable Object (`idFromName`), so the webhook route, the oRPC procedures and the
// WebSocket upgrade all reach the same object.
export const DONATIONS_CHANNEL_PREFIX = 'donations:'

export const donationsChannel = (campaignId: string) =>
  `${DONATIONS_CHANNEL_PREFIX}${campaignId}`

/** The campaign's Durable Object stub. */
export function donationReaderCampaignStub(env: Env, campaignId: string) {
  const ns = env.DonationReaderCampaign
  return ns.get(ns.idFromName(donationsChannel(campaignId)))
}

/** The name of a user's donation reader object (campaign list, saved view): `user:<appUserId>`. */
export const donationReaderUserName = (userId: number) => `user:${userId}`

/** The user's Durable Object stub. */
export function donationReaderUserStub(env: Env, userId: number) {
  const ns = env.DonationReaderUser
  return ns.get(ns.idFromName(donationReaderUserName(userId)))
}
