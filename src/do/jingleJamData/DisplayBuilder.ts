import { getDB } from '../../lib/db/db.ts'
import { and, eq } from 'drizzle-orm'
import { schedulesTable } from '../../lib/db/schema/jj-schema.ts'
import { accounts } from '../../lib/db/schema/auth-schema.ts'
import type {
  CausesDisplayTVType,
  JJCampaignsTVType,
  JJCampaignTVType,
  JJCauseTVType,
} from '../../lib/orpc/public/twitchExtension/contract.ts'
import type { JJCampaignType } from '../../lib/orpc/private/jjData/contract.ts'
import { toCurrencies } from '../utils/currencyFormat.ts'
import {
  normalizeTwitchLogin,
  tiltifySlugToTwitchLoginMap,
  toTwitchUrl,
  toYouTubeUrl,
} from '../utils/twitchLogins.ts'
import type { TiltifyStore } from './TiltifyStore.ts'
import type { TwitchTracker } from './TwitchTracker.ts'
import { chunk } from '../utils/chunk.ts'
import { sameJson } from '../utils/sameJson.ts'
import { putChanged } from '../utils/putChanged.ts'

// Cause colours are entered by hand upstream; only pass on real hex values.
const HEX_COLOR = /^#[0-9a-f]{3,8}$/i
import type { CurrencyStore } from './CurrencyStore.ts'
import type { UserTagsBuilder, UserWithTags } from './UserTagsBuilder.ts'
import type { DonationMatchStore } from './DonationMatchStore.ts'
import type { JJCampaign } from '../types/JJAPIModel.ts'

// A TV cause plus the event year of the raw cause it was built from.
export type StoredTVCause = JJCauseTVType & { year?: number }

// The `campaign:display:*` keys the last build wrote, so the next one can delete the ones it
// doesn't write again without listing the prefix on every build (F-89).
const CAMPAIGN_DISPLAY_KEYS = 'campaigns:display:keys'
const CAMPAIGN_DISPLAY_PREFIX = 'campaign:display:'
// DO storage `delete(keys)` takes at most 128 keys per call.
const MAX_KEYS_PER_DELETE = 128

const isTeamEvent = (c: JJCampaign) => c.type === 'team_event'

// TV/display projections (the hot read path for the Twitch extension and
// overlay). Reads from the Tiltify/Twitch/Currency/UserTags modules plus D1.
//
// Owns storage keys: `campaign:display:*`, `campaigns:display{,:all,:keys}`,
// `causes:display{,:all}`, `cause:tv:*`, `community:campaigns:display{,:all}`.
export class DisplayBuilder {
  constructor(
    private storage: DurableObjectStorage,
    private env: Env,
    private tiltify: TiltifyStore,
    private twitch: TwitchTracker,
    private currency: CurrencyStore,
    private userTags: UserTagsBuilder,
    private donationMatches: DonationMatchStore,
  ) {}

  public async buildDisplayData() {
    // Build and store display projections matching JJCampaignsSchema
    await this.buildAndStoreCampaignsDisplay()

    // Build and store display projections for causes
    await this.buildAndStoreCausesDisplay()

    // Build and store display projections for community campaigns
    await this.buildAndStoreCommunityCampaignsDisplay()
  }

  // --- TV causes ---
  public async setTVCause(cause: StoredTVCause) {
    await putChanged(this.storage, { [this.causeKeyTV(cause.id)]: cause })
  }

  public getTVCause(causeId: string) {
    return this.storage.get(this.causeKeyTV(causeId)) as Promise<
      StoredTVCause | undefined
    >
  }

  // With `year`, only the causes stored for that event year (`cause:tv:*` keeps past years' too).
  public async getCausesTV(year?: number) {
    const map = (await this.storage.list({ prefix: 'cause:tv:' })) as Map<
      string,
      unknown
    >
    const causes = Array.from(map.values()) as StoredTVCause[]
    return year === undefined ? causes : causes.filter((c) => c.year === year)
  }

  // --- Display getters ---
  public getCampaignsDisplay(): Promise<JJCampaignsTVType | undefined> {
    return this.storage.get<JJCampaignsTVType>('campaigns:display')
  }

  public getCampaignsDisplayAll(): Promise<JJCampaignsTVType | undefined> {
    return this.storage.get<JJCampaignsTVType>('campaigns:display:all')
  }

  public getCausesDisplay(): Promise<CausesDisplayTVType | undefined> {
    return this.storage.get<CausesDisplayTVType>('causes:display')
  }

  public getCausesDisplayAll(): Promise<CausesDisplayTVType | undefined> {
    return this.storage.get<CausesDisplayTVType>('causes:display:all')
  }

  public getCommunityCampaignsDisplay(): Promise<
    { count: number; list: JJCampaignType[] } | undefined
  > {
    return this.storage.get<{ count: number; list: JJCampaignType[] }>(
      'community:campaigns:display',
    )
  }

  public getCommunityCampaignsDisplayAll(): Promise<
    { count: number; list: JJCampaignType[] } | undefined
  > {
    return this.storage.get<{ count: number; list: JJCampaignType[] }>(
      'community:campaigns:display:all',
    )
  }

  async getCampaignDisplay(channelId: string) {
    return this.storage.get<JJCampaignTVType>(
      `campaign:display:twitchId:${channelId}`,
    )
  }

  async getAllCampaignDisplay() {
    const map = await this.storage.list({
      prefix: `campaign:display:twitchId:`,
    })
    return Array.from(map.values()) as JJCampaignTVType[]
  }

  // --- Builders ---
  // Builds and stores display projections matching JJCampaignsSchema
  private async buildAndStoreCampaignsDisplay() {
    try {
      const usdRate = await this.currency.getDollarConversionRate()
      const eurRate = await this.currency.getGbpToEurRate()
      const tiltifyUsers = await this.tiltify.getTiltifyUsersMap()
      const rawCampaigns = await this.tiltify.getCampaigns()
      const matchState = await this.donationMatches.getState()
      const accountChannels = await this.tiltify.getAccountTwitchChannels()
      const invalidLogins = new Set(await this.twitch.getInvalidTwitchLogins())
      const liveLogins = new Set(
        (await this.twitch.getLiveLogins()).map((l) => l.toLowerCase()),
      )

      // Build display items for ALL campaigns
      const displayEntries: Record<string, JJCampaignTVType> = {}
      // Team campaigns' per-owner keys, used only when the owner has no campaign of their own
      const teamEntries: Record<string, JJCampaignTVType> = {}
      const builtList: JJCampaignTVType[] = await Promise.all(
        rawCampaigns.map(async (c) => {
          const userSlug = c.user.slug
          const login = this.tiltify.campaignTwitchLogin(
            userSlug,
            tiltifyUsers.get(userSlug),
            accountChannels,
          )
          // A Twitch link needs no stored Twitch record (F-104): the account's channel row, else
          // the record validateTwitchChannels stored, else just the login (Tiltify avatar).
          // Logins Twitch reported as unknown get no link.
          let twitch: JJCampaignTVType['twitch'] | undefined = undefined
          let twitchId = ''
          if (login && !invalidLogins.has(login)) {
            const account = accountChannels.get(userSlug.toLowerCase())
            const channel =
              account?.login === login
                ? {
                    id: account.id,
                    display_name: account.displayName,
                    profile_image_url: account.profileImageUrl ?? undefined,
                  }
                : await this.twitch.getTwitchUserByLogin(login)
            twitchId = channel?.id ?? ''
            twitch = {
              name: channel?.display_name || login,
              avatar: channel?.profile_image_url || c.user.avatar || '',
              isLive: liveLogins.has(login),
              url: `https://twitch.tv/${login}`,
            }
          }

          const matchStarts = matchState[c.id]?.activeStarts ?? null
          const display: JJCampaignTVType = {
            tiltifySlug: c.user.slug,
            campaignName: c.name,
            tiltifyUrl: c.url,
            tiltifyName: c.user.name,
            tiltifyDescription: c.description,
            tiltifyCauseId: c.causeId ? c.causeId : undefined,
            avatar: c.user.avatar ?? '',
            raised: toCurrencies(c.raised, usdRate, eurRate),
            goal: toCurrencies(c.goal, usdRate, eurRate),
            twitch,
            hasActiveDonationMatch: matchStarts !== null,
            donationMatchStartsAt:
              matchStarts === null ? null : new Date(matchStarts),
          }
          const entries = isTeamEvent(c) ? teamEntries : displayEntries
          entries[`campaign:display:${userSlug}`] = display
          if (twitchId !== '') {
            entries[`campaign:display:twitchId:${twitchId}`] = display
          }
          return display
        }),
      )
      // A team campaign's raised is the sum of its members' campaigns, which are listed too, and
      // its `user` is the team owner: listed, the owner showed twice (F-108). Leave it out of the
      // list; for the owner's channel only when they have no campaign of their own.
      const allDisplayList = builtList.filter((_, i) => !isTeamEvent(rawCampaigns[i]))
      for (const [key, display] of Object.entries(teamEntries)) {
        displayEntries[key] ??= display
      }

      // Batch write all campaign display entries
      await putChanged(this.storage, displayEntries)
      await this.deleteUnwrittenCampaignDisplays(Object.keys(displayEntries))

      // Create TOP 100 slice by raised GBP descending
      const top100 = [...allDisplayList]
        .sort((a, b) => b.raised.gbp - a.raised.gbp)
        .slice(0, 100)

      const campaignsDisplayTop: JJCampaignsTVType = {
        count: top100.length,
        campaigns: top100,
        date: new Date(),
      }
      const campaignsDisplayAll: JJCampaignsTVType = {
        count: allDisplayList.length,
        campaigns: allDisplayList,
        date: new Date(),
      }

      // Batch write summary display entries
      await this.storage.put({
        'campaigns:display': campaignsDisplayTop,
        'campaigns:display:all': campaignsDisplayAll,
      })
    } catch (e) {
      console.error('build display campaigns', e)
    }
  }

  // Build and store display projections for causes matching causesContract output
  private async buildAndStoreCausesDisplay() {
    try {
      const usdRate = await this.currency.getDollarConversionRate()
      const eurRate = await this.currency.getGbpToEurRate()

      const rawCauses = await this.tiltify.getCauses()
      const year = await this.tiltify.getEventYear()

      const causes: JJCauseTVType[] = await Promise.all(
        rawCauses.map(async (c) => {
          const raised = toCurrencies(c.raised, usdRate, eurRate)
          return {
            id: c.id,
            name: c.name,
            logo: c.logo,
            description: c.description,
            color: c.color && HEX_COLOR.test(c.color) ? c.color : undefined,
            url: c.url,
            donateUrl: c.donateUrl,
            raised: raised,
          }
        }),
      )

      // The year goes on the overlay's `cause:tv:*` entries only, not into `causes:display`.
      await Promise.all(
        causes.map((c, i) => this.setTVCause({ ...c, year: rawCauses[i].year })),
      )

      // `cause:raw:*` keeps past years' causes (and un-stamped ones from before the year stamp);
      // the extension only lists the current event's (F-89).
      const current = causes.filter((_, i) => rawCauses[i].year === year)
      const output: CausesDisplayTVType = {
        count: current.length,
        causes: current,
      }

      await putChanged(this.storage, { 'causes:display': output })
    } catch (e) {
      console.error('build display causes', e)
    }
  }

  private async buildAndStoreCommunityCampaignsDisplay() {
    const rawCampaigns = await this.tiltify.getCampaigns()
    try {
      const usdRate = await this.currency.getDollarConversionRate()
      const eurRate = await this.currency.getGbpToEurRate()

      const slugs = Array.from(
        new Set(
          rawCampaigns
            .map((c) => c.user?.slug)
            .filter((s): s is string => Boolean(s)),
        ),
      )

      let scheduleByTiltify = new Map<string, string>()
      const year = new Date().getUTCFullYear() // as in ScheduleBuilder (BG-2)
      if (slugs.length > 0) {
        try {
          const db = getDB(this.env)
          // accounts directly, not user_display_view: only the Tiltify slug is needed (BG-2).
          // By id, so the last schedule wins a duplicate slug, as with the old scan order.
          const rows = await db
            .select({
              tiltifySlug: accounts.tiltifySlug,
              scheduleSlug: schedulesTable.slug,
            })
            .from(schedulesTable)
            .innerJoin(
              accounts,
              and(
                eq(accounts.userId, schedulesTable.ownerId),
                eq(accounts.provider, 'tiltify'),
              ),
            )
            .where(
              and(
                eq(schedulesTable.year, year),
                eq(schedulesTable.visible, true),
                eq(schedulesTable.primary, true),
              ),
            )
            .orderBy(schedulesTable.id)
            .all()
          scheduleByTiltify = new Map(
            rows.flatMap((r) =>
              r.tiltifySlug ? [[r.tiltifySlug, r.scheduleSlug] as const] : [],
            ),
          )
        } catch (e) {
          console.error('schedule lookup failed', e)
        }
      }

      const userTags = await this.userTags.getUserTagsDisplay()
      let userTagsMap = new Map<string, UserWithTags>()
      if (userTags) {
        userTagsMap = new Map<string, UserWithTags>(
          userTags.map((u) => [u.tiltifySlug, u]),
        )
      }

      const tiltifyUsers = await this.tiltify.getTiltifyUsersMap()
      const matchState = await this.donationMatches.getState()

      const listAll = await Promise.all(
        rawCampaigns.map(async (c) => {
          const userSlug = c.user.slug
          const user = tiltifyUsers.get(userSlug)
          const userTwitch =
            tiltifySlugToTwitchLoginMap.get(userSlug) ?? user?.social.twitch
          const userYoutube = user?.social.youtube
          const login = userTwitch ? normalizeTwitchLogin(userTwitch) : undefined

          let tuser = undefined

          if (login) {
            tuser = await this.twitch.getTwitchUserByLogin(login)
          }

          const twitchAvatar = (tuser as any)?.profile_image_url
          const twitch = userTwitch ? toTwitchUrl(userTwitch) : undefined

          const youtube = userYoutube ? toYouTubeUrl(userYoutube) : undefined

          const val = await this.twitch.getCampaignLive(c.user.slug)
          const sSlug = userSlug ? scheduleByTiltify.get(userSlug) : undefined

          const matchStarts = matchState[c.id]?.activeStarts ?? null
          const display: JJCampaignType = {
            campaignName: c.name,
            tiltifyUrl: c.url,
            tiltifySlug: c.user.slug,
            tiltifyName: c.user.name,
            tiltifyDescription: c.description || undefined,
            tiltifyCauseId: c.causeId,
            avatar: twitchAvatar ?? c.user.avatar ?? '',
            raised: toCurrencies(c.raised, usdRate, eurRate),
            twitch,
            youtube,
            isTwitchLive: val ?? false,
            scheduleUrl: sSlug ? `/schedules/${sSlug}` : undefined,
            tags: userTagsMap.get(c.user.slug)?.tags ?? [],
            hasActiveDonationMatch: matchStarts !== null,
            donationMatchStartsAt:
              matchStarts === null ? null : new Date(matchStarts),
          }

          return display
        }),
      )

      // Create TOP 100 slice by raised GBP descending
      const listTop = [...listAll]
        .sort((a, b) => b.raised.gbp - a.raised.gbp)
        .slice(0, 100)

      // Batch write both community campaign display entries
      await putChanged(this.storage, {
        'community:campaigns:display': {
          count: listTop.length,
          list: listTop,
        },
        'community:campaigns:display:all': {
          count: listAll.length,
          list: listAll,
        },
      })
    } catch (e) {
      console.error('build display community campaigns', e)
    }
  }

  // Deletes the `campaign:display:*` keys the previous build wrote that this one didn't. Without
  // an index yet (first build after the deploy), lists the prefix once instead.
  private async deleteUnwrittenCampaignDisplays(written: string[]) {
    const previous =
      (await this.storage.get<string[]>(CAMPAIGN_DISPLAY_KEYS)) ??
      Array.from(
        (await this.storage.list({ prefix: CAMPAIGN_DISPLAY_PREFIX })).keys(),
      )
    const keep = new Set(written)
    const stale = previous.filter((k) => !keep.has(k))
    for (const keys of chunk(stale, MAX_KEYS_PER_DELETE)) {
      await this.storage.delete(keys)
    }
    if (!sameJson(previous, written)) {
      await this.storage.put(CAMPAIGN_DISPLAY_KEYS, written)
    }
  }

  private causeKeyTV(causeId: string) {
    return `cause:tv:${causeId}`
  }
}
