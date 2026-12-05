import type {
  DonationReaderCampaignItem,
  TiltifyIntegrationEventWire,
  TiltifyMoneyWire,
  TiltifyTeamCampaignWire,
  TiltifyTeamWire,
} from '../../lib/schema/donationReader.ts'

// A user's campaign picker list, built from Tiltify wire objects: the user's integration events
// (personal campaigns and team campaigns) plus the team campaigns of every team they are in,
// deduped by id and sorted active first, newest first. Pure functions; the user Durable Object
// does the fetching and caching.

/** Teams whose campaigns are listed (users/{id}/teams beyond this are dropped). */
export const MAX_TEAMS = 25
/** Most campaigns kept in the list (keeps the stored record small). */
export const MAX_CAMPAIGNS = 500

export type TeamCampaigns = { team: TiltifyTeamWire; campaigns: TiltifyTeamCampaignWire[] }

const money = (m: TiltifyMoneyWire | null | undefined) =>
  m ? { currency: m.currency, value: m.value } : null

const isActive = (status: string | null, retiredAt: string | null) =>
  status === 'published' && !retiredAt

/**
 * An integration event is a team campaign when it carries team-only fields (`team_id` / `team`)
 * and no `user_id`. A personal campaign with `team_campaign_id` is a member campaign of that team
 * campaign, still kind 'campaign'.
 */
export function integrationEventKind(e: TiltifyIntegrationEventWire): 'campaign' | 'team' {
  return (e.team_id || e.team) && !e.user_id ? 'team' : 'campaign'
}

export function fromIntegrationEvent(
  e: TiltifyIntegrationEventWire,
  teamNames: ReadonlyMap<string, string> = new Map(),
): DonationReaderCampaignItem {
  const kind = integrationEventKind(e)
  const status: string | null = e.status
  const retiredAt = e.retired_at ?? null
  const team = kind === 'team'
  return {
    id: e.id,
    name: e.name,
    kind,
    status,
    active: isActive(status, retiredAt),
    url: e.url ?? null,
    publishedAt: e.published_at ?? null,
    retiredAt,
    causeId: e.cause_id ?? null,
    fundraisingEventId: e.fundraising_event_id ?? null,
    teamCampaignId: team ? null : (e.team_campaign_id ?? null),
    teamName: e.team?.name ?? (e.team_id ? teamNames.get(e.team_id) : undefined) ?? null,
    amountRaised: team
      ? money(e.total_amount_raised ?? e.amount_raised)
      : money(e.amount_raised ?? e.total_amount_raised),
    jingleJam: false,
  }
}

/** A team campaign. The wire has no cause or fundraising event id, so both stay null here. */
export function fromTeamCampaign(
  tc: TiltifyTeamCampaignWire,
  team?: TiltifyTeamWire,
): DonationReaderCampaignItem {
  const status: string | null = tc.status
  const retiredAt = tc.retired_at ?? null
  return {
    id: tc.id,
    name: tc.name,
    kind: 'team',
    status,
    active: isActive(status, retiredAt),
    url: tc.url ?? null,
    publishedAt: tc.published_at ?? null,
    retiredAt,
    causeId: null,
    fundraisingEventId: null,
    teamCampaignId: null,
    teamName: tc.team?.name ?? team?.name ?? null,
    amountRaised: money(tc.total_amount_raised ?? tc.amount_raised),
    jingleJam: false,
  }
}

/**
 * The same campaign from two sources: field by field, `a` wins where it has a value. Kind is
 * 'team' if either source says so.
 */
export function mergeItems(
  a: DonationReaderCampaignItem,
  b: DonationReaderCampaignItem,
): DonationReaderCampaignItem {
  const kind = a.kind === 'team' || b.kind === 'team' ? 'team' : 'campaign'
  const status = a.status ?? b.status
  const retiredAt = a.retiredAt ?? b.retiredAt
  return {
    id: a.id,
    name: a.name || b.name,
    kind,
    status,
    active: isActive(status, retiredAt),
    url: a.url ?? b.url,
    publishedAt: a.publishedAt ?? b.publishedAt,
    retiredAt,
    causeId: a.causeId ?? b.causeId,
    fundraisingEventId: a.fundraisingEventId ?? b.fundraisingEventId,
    teamCampaignId: kind === 'team' ? null : (a.teamCampaignId ?? b.teamCampaignId),
    teamName: a.teamName ?? b.teamName,
    amountRaised: a.amountRaised ?? b.amountRaised,
    jingleJam: false,
  }
}

function publishedMs(item: DonationReaderCampaignItem): number | null {
  if (!item.publishedAt) return null
  const ms = Date.parse(item.publishedAt)
  return Number.isNaN(ms) ? null : ms
}

/** Active first, then newest `publishedAt` (unknown last), then name, then id. */
export function compareCampaigns(
  a: DonationReaderCampaignItem,
  b: DonationReaderCampaignItem,
): number {
  if (a.active !== b.active) return a.active ? -1 : 1
  const pa = publishedMs(a)
  const pb = publishedMs(b)
  if (pa !== pb) {
    if (pa === null) return 1
    if (pb === null) return -1
    return pb - pa
  }
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  if (byName !== 0) return byName
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/**
 * Integration events ∪ team campaigns, deduped by id (the team_campaigns copy wins field by
 * field), member campaigns given their team's name when the team campaign is listed, sorted and
 * capped at MAX_CAMPAIGNS.
 */
export function buildCampaignList(input: {
  integrationEvents: TiltifyIntegrationEventWire[]
  teams: TeamCampaigns[]
}): DonationReaderCampaignItem[] {
  const teamNames = new Map(input.teams.map(({ team }) => [team.id, team.name]))
  const byId = new Map<string, DonationReaderCampaignItem>()
  const add = (item: DonationReaderCampaignItem) => {
    const existing = byId.get(item.id)
    byId.set(item.id, existing ? mergeItems(existing, item) : item)
  }
  for (const { team, campaigns } of input.teams) {
    for (const tc of campaigns) add(fromTeamCampaign(tc, team))
  }
  for (const e of input.integrationEvents) add(fromIntegrationEvent(e, teamNames))

  const items = [...byId.values()].map((item) => {
    if (item.kind !== 'campaign' || !item.teamCampaignId || item.teamName) return item
    const teamName = byId.get(item.teamCampaignId)?.teamName ?? null
    return teamName ? { ...item, teamName } : item
  })
  items.sort(compareCampaigns)
  return items.slice(0, MAX_CAMPAIGNS)
}
