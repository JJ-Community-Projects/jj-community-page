import type { TiltifyFactWire } from '../../lib/schema/donationReader.ts'

export type CampaignKind = 'campaign' | 'team'

export const DIRECT_DONATION_EVENT = 'public:direct:donation_updated'
export const INDIRECT_DONATION_EVENT = 'public:indirect:donation_updated'

/** A team campaign: Tiltify's own usage type when present, else a team owner and no user. */
export function factKind(fact: TiltifyFactWire): CampaignKind {
  const usage = fact.usage_type
  if (usage === 'team_campaign' || usage === 'team_event') return 'team'
  if (usage) return 'campaign'
  return fact.team && !fact.user ? 'team' : 'campaign'
}

/** The webhook events a campaign subscribes to (a team campaign also gets its members'). */
export function subscriptionEventTypes(kind: CampaignKind): string[] {
  return kind === 'team'
    ? [DIRECT_DONATION_EVENT, INDIRECT_DONATION_EVENT]
    : [DIRECT_DONATION_EVENT]
}
