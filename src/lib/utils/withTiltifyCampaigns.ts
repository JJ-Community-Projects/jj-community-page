import type { CompactYogsSchedule } from './compactYogsSchedule.ts'
import type { YogsCreator, YogsStream } from '../orpc/private/yogs/contract.ts'

type Campaign = NonNullable<YogsCreator['campaign']>

/**
 * The schedule with each creator's own Tiltify campaign (content `tiltifyCampaigns/<year>.yaml`, by
 * creator id). The compact form holds every creator once, so streams pick it up through their indexes.
 * Returns new creator objects: the input may be shared.
 */
export function withTiltifyCampaigns(
  schedule: CompactYogsSchedule,
  campaigns: Record<string, Campaign> | undefined,
): CompactYogsSchedule {
  if (!campaigns) return schedule
  return {
    ...schedule,
    creators: schedule.creators.map((creator) => {
      const campaign = campaigns[creator.id]
      return campaign
        ? { ...creator, campaign: { name: campaign.name, url: campaign.url } }
        : creator
    }),
  }
}

/** A stream's creators (and its owner) that have a campaign, each once, by name. */
export function campaignCreators(stream: YogsStream): YogsCreator[] {
  const all = [...(stream.creators ?? []), ...(stream.owner ? [stream.owner] : [])]
  const seen = new Set<string>()
  return all
    .filter((creator) => {
      if (!creator.campaign || seen.has(creator.id)) return false
      seen.add(creator.id)
      return true
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const hasCampaigns = (stream: YogsStream) =>
  !!stream.creators?.some((creator) => creator.campaign) || !!stream.owner?.campaign
