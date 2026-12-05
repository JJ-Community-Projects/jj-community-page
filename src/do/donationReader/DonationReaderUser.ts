import { DurableObject } from 'cloudflare:workers'
import { z } from 'zod/v4'
import {
  listTeamCampaigns,
  listUserIntegrationEvents,
  listUserTeams,
  TiltifyHttpError,
} from '../../lib/external-apis/tiltify/index.ts'
import {
  DonationReaderPrefsSchema,
  type DonationReaderCampaignItem,
  type DonationReaderCampaignList,
  type DonationReaderPrefs,
  type TiltifyTeamWire,
} from '../../lib/schema/donationReader.ts'
import { TiltifyAPI } from '../../lib/TiltifyAPI.ts'
import { buildCampaignList, MAX_TEAMS } from './campaignList.ts'

// One app user's donation reader state, keyed `user:<appUserId>` (channels.ts):
//
// - The campaigns the user may read: their Tiltify integration events (personal and team
//   campaigns) plus the team campaigns of every team they are in, fetched with the app token
//   and cached for 10 minutes. The oRPC access check (`isOwnCampaign`) reads the same list.
// - Their last opened campaign and saved sort + filter + page size.
//
// Two storage records, no alarm. Never logs tokens: statuses and counts only.

const MINUTE = 60_000
export const CAMPAIGN_LIST_TTL_MS = 10 * MINUTE

const KEY = { campaigns: 'campaignList', prefs: 'prefs' } as const

type StoredCampaignList = {
  /** The Tiltify user the list was fetched for; another id never reads it. */
  tiltifyUserId: string
  fetchedAt: number
  campaigns: DonationReaderCampaignItem[]
}

const IdSchema = z.string().min(1).max(64)
const CampaignsInputSchema = z.object({
  tiltifyUserId: IdSchema,
  force: z.boolean().optional(),
})
const CampaignLookupSchema = z.object({ tiltifyUserId: IdSchema, campaignId: IdSchema })
const LastCampaignSchema = DonationReaderPrefsSchema.shape.lastCampaignId
const ViewSchema = DonationReaderPrefsSchema.shape.view

/** Fresh: fetched less than CAMPAIGN_LIST_TTL_MS ago (a future fetchedAt is not fresh). */
function isFresh(fetchedAt: number, now: number) {
  const age = now - fetchedAt
  return age >= 0 && age < CAMPAIGN_LIST_TTL_MS
}

/** A stored view, validated; an invalid page size alone is dropped (reads as the default). */
function readView(stored: unknown): DonationReaderPrefs['view'] {
  const view = ViewSchema.safeParse(stored ?? null)
  if (view.success) return view.data
  if (stored && typeof stored === 'object' && 'pageSize' in stored) {
    const rest: Record<string, unknown> = { ...stored }
    delete rest.pageSize
    const withoutPageSize = ViewSchema.safeParse(rest)
    if (withoutPageSize.success) return withoutPageSize.data
  }
  return null
}

function settled<T>(result: PromiseSettledResult<T>): T {
  if (result.status === 'rejected') throw result.reason
  return result.value
}

function dedupeTeams(teams: TiltifyTeamWire[]): TiltifyTeamWire[] {
  const seen = new Set<string>()
  return teams.filter((team) => {
    if (seen.has(team.id)) return false
    seen.add(team.id)
    return true
  })
}

export class DonationReaderUser extends DurableObject<Env> {
  /** The running Tiltify fetch: concurrent calls for the same Tiltify user share it. */
  private pending: {
    tiltifyUserId: string
    promise: Promise<DonationReaderCampaignList>
  } | null = null

  // -------------------------------------------------------------------------------------------
  // Campaign list

  /**
   * The user's campaigns, active first. Served from the cache while it is younger than 10 minutes
   * (unless `force`). When Tiltify fails, the last cached list comes back with `stale: true`; with
   * nothing cached the error is rethrown.
   */
  async campaigns(input: {
    tiltifyUserId: string
    force?: boolean
  }): Promise<DonationReaderCampaignList> {
    const { tiltifyUserId, force } = CampaignsInputSchema.parse(input)
    if (!force) {
      const cached = await this.cachedList(tiltifyUserId)
      if (cached && isFresh(cached.fetchedAt, Date.now())) {
        return { campaigns: cached.campaigns, fetchedAt: cached.fetchedAt, stale: false }
      }
    }
    if (this.pending?.tiltifyUserId === tiltifyUserId) return this.pending.promise

    const entry = { tiltifyUserId, promise: this.refresh(tiltifyUserId) }
    this.pending = entry
    try {
      return await entry.promise
    } finally {
      if (this.pending === entry) this.pending = null
    }
  }

  /** Whether the campaign (personal, team, or a team the user is in) is in the user's list. */
  async isOwnCampaign(input: { tiltifyUserId: string; campaignId: string }): Promise<boolean> {
    return (await this.findCampaign(input)) !== null
  }

  /** The campaign's kind from the user's list, or null when it isn't one of theirs. */
  async campaignKind(input: {
    tiltifyUserId: string
    campaignId: string
  }): Promise<'campaign' | 'team' | null> {
    return (await this.findCampaign(input))?.kind ?? null
  }

  private async findCampaign(input: {
    tiltifyUserId: string
    campaignId: string
  }): Promise<DonationReaderCampaignItem | null> {
    const { tiltifyUserId, campaignId } = CampaignLookupSchema.parse(input)
    const list = await this.campaigns({ tiltifyUserId })
    return list.campaigns.find((c) => c.id === campaignId) ?? null
  }

  private async cachedList(tiltifyUserId: string): Promise<StoredCampaignList | null> {
    const stored = await this.ctx.storage.get<StoredCampaignList>(KEY.campaigns)
    return stored?.tiltifyUserId === tiltifyUserId ? stored : null
  }

  private async refresh(tiltifyUserId: string): Promise<DonationReaderCampaignList> {
    try {
      const campaigns = await this.fetchCampaigns(tiltifyUserId)
      const fetchedAt = Date.now()
      const record: StoredCampaignList = { tiltifyUserId, fetchedAt, campaigns }
      await this.ctx.storage.put(KEY.campaigns, record)
      return { campaigns, fetchedAt, stale: false }
    } catch (error) {
      const status = error instanceof TiltifyHttpError ? error.status : null
      const cached = await this.cachedList(tiltifyUserId)
      if (cached) {
        console.warn('[donation-reader] campaign list fetch failed, serving the cached list', {
          status,
          ageMs: Date.now() - cached.fetchedAt,
        })
        return { campaigns: cached.campaigns, fetchedAt: cached.fetchedAt, stale: true }
      }
      console.error('[donation-reader] campaign list fetch failed', {
        status,
        error: error instanceof Error ? error.name : 'unknown',
      })
      throw error
    }
  }

  /**
   * integration_events and teams, then each team's team_campaigns (first MAX_TEAMS teams). Every
   * call is awaited before the first failure is thrown, so none is left running.
   */
  private async fetchCampaigns(tiltifyUserId: string): Promise<DonationReaderCampaignItem[]> {
    const token = await new TiltifyAPI(this.env).getAppToken()
    if (!token) throw new Error('Tiltify app token unavailable')

    const [eventsResult, teamsResult] = await Promise.allSettled([
      listUserIntegrationEvents(token, tiltifyUserId),
      listUserTeams(token, tiltifyUserId),
    ])
    const integrationEvents = settled(eventsResult)
    const allTeams = dedupeTeams(settled(teamsResult))
    if (allTeams.length > MAX_TEAMS) {
      console.warn('[donation-reader] campaign list: teams capped', {
        teams: allTeams.length,
        cap: MAX_TEAMS,
      })
    }
    const teams = allTeams.slice(0, MAX_TEAMS)
    const teamCampaigns = (
      await Promise.allSettled(teams.map((team) => listTeamCampaigns(token, team.id)))
    ).map(settled)

    return buildCampaignList({
      integrationEvents,
      teams: teams.map((team, i) => ({ team, campaigns: teamCampaigns[i] ?? [] })),
    })
  }

  // -------------------------------------------------------------------------------------------
  // Preferences

  /**
   * Last campaign and saved view; a stored value that no longer validates reads as null. A page
   * size that doesn't validate only drops the page size (the default, 50), not the whole view.
   */
  async getPrefs(): Promise<DonationReaderPrefs> {
    const stored = await this.ctx.storage.get<Partial<DonationReaderPrefs>>(KEY.prefs)
    const lastCampaignId = LastCampaignSchema.safeParse(stored?.lastCampaignId ?? null)
    return {
      lastCampaignId: lastCampaignId.success ? lastCampaignId.data : null,
      view: readView(stored?.view),
    }
  }

  async setLastCampaign(campaignId: string | null): Promise<void> {
    const lastCampaignId = LastCampaignSchema.parse(campaignId)
    const prefs = await this.getPrefs()
    await this.ctx.storage.put(KEY.prefs, { ...prefs, lastCampaignId })
  }

  async setView(view: DonationReaderPrefs['view']): Promise<void> {
    const parsed = ViewSchema.parse(view)
    const prefs = await this.getPrefs()
    await this.ctx.storage.put(KEY.prefs, { ...prefs, view: parsed })
  }
}
