import { implement, ORPCError, os as server } from '@orpc/server'
import {
  contracts,
  type ExtensionConfigTVType,
  type JJCampaignTVType,
  type JJCampaignsTVType,
  type StreamTVType,
} from './contract.ts'
import { twitchThumbnail } from '../../../utils/twitchImages.ts'
import { normalizeTwitchLogin } from '../../../../do/utils/twitchLogins.ts'
import { getCollection, getEntries, getEntry } from 'astro:content'
import { hasAstroContext } from '../../middleware/hasAstroContext.ts'
import { getStreamColors } from '../../../../functions/jjDatesToColors.ts'
import { DateTime } from 'luxon'
import { cacheMiddleware } from '../../middleware/cacheControl.ts'
import { cached } from '../../middleware/cached.ts'
import { rangeFromData } from '../../../utils/rangeFromData.ts'
import type { ResponseHeadersPluginContext } from '@orpc/server/plugins'
import { dbMiddleware } from '../../middleware/dbMiddleware.ts'
import { and, eq, gte, inArray, or } from 'drizzle-orm'
import {
  schedulesTable,
  streamParticipantsTable,
  streamsTable,
  teamMembersTable,
} from '../../../db/schema/jj-schema.ts'
import { userDisplayView } from '../../../db/schema/views-schema.ts'
import { friendsTable } from '../../../db/schema/auth-schema.ts'
import {
  type CreatorType,
  getUserIdByTwitchChannelId,
  isCachedNotFound,
  loadCause,
  loadOverview,
  loadUserData,
  loadUserExtensionConfig,
  loadUserRelatedSchedule,
  loadUserRelations,
  loadUserSchedule,
  notFoundError,
  sortCampaigns,
  storeCause,
  storeOverview,
  storeNotFound,
  storeUserData,
  storeUserExtensionConfig,
  storeUserRelatedSchedule,
  storeUserRelations,
  storeUserSchedule,
  type StreamType,
  type UserExtensionTab,
  valueToCurrencies,
  type YogsScheduleOutput,
} from './util.ts'
import { CACHE_POLICY } from '../../../services/cachePolicy.ts'
import {
  DEMO_YEAR,
  demo,
  demoCampaigns,
  demoCauses,
  demoConfig,
  demoOverview,
  demoSchedule,
  demoUserConfig,
  demoUserData,
  demoUserSchedule,
} from './demo.ts'
import { putCache } from '../../../services/kvCache.ts'
import { inlineCauseLogo, inlineCauseLogos } from '../../../services/causeLogos.ts'
import { getScheduleFromContentForCreator } from '../../../../content/getYogsScheduleFromContent.ts'
import { extensionCreatorAvatar, extensionCreatorAvatarById } from './extensionAvatar.ts'
import type {
  ContentCreator,
  ContentTwitchUser,
} from '../../../model/ContentTypes.ts'

const yogsMembers = [
  '20786541',
  '26538483',
  '21945983',
  '19309473',
  '22168131',
  '38051463',
  '12131870',
  '21615575',
  '26574506',
  '43903804',
  '91990032',
  '87245015',
  '145983935',
  '46969360',
  '96502692',
  '21285936',
  '38167015',
  '43903922',
  '113954840',
  '42314834',
  '37569443',
  '24070690',
  '219068259',
  '62568743',
  '52172280',
  '62904151',
  '31883069',
  '40639871',
  '141902679',
  '416016021',
  '44135610',
  '27063689',
  '38180017',
  '79911474',
  '64758947',
  '239617169',
  '150004439',
  '21069037',
  '465613748',
  '91904368',
  '48950229',
  '68525019',
  '172932486',
  '57595823',
  '32155062',
  '1012950837',
]
// The precomputed campaign display carries the 300x300 Twitch avatar; the panel shows it small
const withTwitchThumbnail = <T extends JJCampaignTVType>(campaign: T): T =>
  campaign.twitch
    ? {
        ...campaign,
        twitch: { ...campaign.twitch, avatar: twitchThumbnail(campaign.twitch.avatar) },
      }
    : campaign

const yogsId = '20786541'
const ostofbot = '960814823'

interface ORPCContext extends ResponseHeadersPluginContext {
  locals?: App.Locals
  request?: Request
  env?: Env
}

const rateLimit = server.$context<ORPCContext>().middleware(
  async (
    { context, next },
    input: {
      channelId: string
      userId: string
    },
  ) => {
    const key = `TwitchExtensionRateLimiter:${input.channelId}:${input.userId}`
    const TwitchExtensionRateLimiter = context.env!.TwitchExtensionRateLimiter
    const doId = TwitchExtensionRateLimiter.idFromName(key)
    const stub = TwitchExtensionRateLimiter.get(doId)
    const result = await stub.attempt()
    context.resHeaders?.set(
      'X-RateLimit-Remaining',
      result.remainingTokens.toString(),
    )
    if (!result.allowed) {
      context.resHeaders?.set(
        'Retry-After',
        (result.retryAfterMs / 1000).toFixed(3),
      )
      throw new ORPCError('TOO_MANY_REQUESTS')
    }
    return next()
  },
)

const os = implement(contracts).use(hasAstroContext)

type ExtensionInput = { channelId: string; userId: string }

const extensionConfig = os.extensionConfigContract
  .use(
    cacheMiddleware({
      maxAge: 120,
      sMaxAge: 120,
      staleWhileRevalidate: 30,
    }),
  )
  .use(demo(demoConfig))
  .use(cached('config', () => ''))
  .use(rateLimit)
  .handler(async ({ context, input }) => {
    const cachedConfig = await context.env.KV.get('twitch-extension:config')

    if (cachedConfig !== null) {
      return JSON.parse(cachedConfig)
    }

    const ConfigDO = context.env.ConfigDO
    const stubId = ConfigDO.idFromName('ConfigDO')
    const stub = ConfigDO.get(stubId)

    // Base configs
    const year = await stub.getNumberConfig('twitch-extension:config.year')

    // Visibility toggles
    const showYogsSchedule = await stub.getBooleanConfig(
      'twitch-extension:config.showYogsSchedule',
    )
    const showHeadlinerSchedule = await stub.getBooleanConfig(
      'twitch-extension:config.showHeadlinerSchedule',
    )
    const showCharities = await stub.getBooleanConfig(
      'twitch-extension:config.showCharities',
    )
    const showFundraisers = await stub.getBooleanConfig(
      'twitch-extension:config.showFundraisers',
    )
    const showUserFundraiser = await stub.getBooleanConfig(
      'twitch-extension:config.showUserFundraiser',
    )
    const showUserSchedule = await stub.getBooleanConfig(
      'twitch-extension:config.showUserSchedule',
    )

    // Refresh intervals
    const refreshIntervalYogsSchedule = await stub.getNumberConfig(
      'twitch-extension:config.refreshInterval.yogsSchedule',
    )
    const refreshIntervalCharities = await stub.getNumberConfig(
      'twitch-extension:config.refreshInterval.charities',
    )
    const refreshIntervalFundraisers = await stub.getNumberConfig(
      'twitch-extension:config.refreshInterval.fundraisers',
    )

    // Donation link and tracker
    const donationLinkUrl = await stub.getStringConfig?.(
      'twitch-extension:config.donationLink.url',
    )
    const donationLinkVisible = await stub.getBooleanConfig(
      'twitch-extension:config.donationLink.visible',
    )
    const donationLinkText = await stub.getStringConfig?.(
      'twitch-extension:config.donationLink.text',
    )
    const donationTrackerUrl = await stub.getStringConfig?.(
      'twitch-extension:config.donationTrackerUrl',
    )

    const config: ExtensionConfigTVType = {
      year: year ?? 2025,
      showYogsSchedule: showYogsSchedule ?? false,
      showHeadlinerSchedule: showHeadlinerSchedule ?? false,
      showCharities: showCharities ?? false,
      showFundraisers: showFundraisers ?? false,
      showUserFundraiser: showUserFundraiser ?? false,
      showUserSchedule: showUserSchedule ?? false,
      refreshInterval: {
        yogsSchedule: refreshIntervalYogsSchedule ?? 1000 * 60 * 15,
        charities: refreshIntervalCharities ?? 1000 * 60 * 2,
        fundraisers: refreshIntervalFundraisers ?? 1000 * 60 * 2,
      },
      donationLink: {
        url: donationLinkUrl ?? '',
        visible: donationLinkVisible ?? false,
        text: donationLinkText ?? 'Donate',
      },
      donationTrackerUrl: donationTrackerUrl ?? '',
      timestamp: DateTime.now().toUTC().toISO(),
    }

    await putCache(
      context.env.KV,
      'twitch-extension:config',
      JSON.stringify(config),
      {
        expirationTtl: 120,
      },
    )

    return config
  })

const userExtensionConfig = os.userExtensionConfigContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 120,
    }),
  )
  .use(demo(demoUserConfig))
  .use(cached('config', (i: ExtensionInput) => i.channelId))
  .use(rateLimit)
  .use(dbMiddleware)
  .handler(async ({ context, input }) => {
    // Try KV cache first
    const cached = await loadUserExtensionConfig(
      context.env.KV,
      input.channelId,
    )

    if (cached) {
      return cached
    }

    if (input.channelId === ostofbot) {
      return {
        hasCampaign: true,
        hasSchedule: true,
        tabs: ['user-schedule', 'charities', 'fundraisers', 'yogs'],
      }
    }

    const isYogs = input.channelId === yogsId
    if (isYogs) {
      return {
        hasCampaign: false,
        hasSchedule: false,
        tabs: ['yogs', 'charities', 'fundraisers'],
      }
    }

    const isYogsMember = yogsMembers.includes(input.channelId)

    if (isYogsMember) {
      const JJDO = context.env.JingleJamData
      const jjStub = JJDO.get(JJDO.idFromName('JJ_API_CACHE'))
      const campaignByTwitchId = await jjStub.getCampaignDisplay(input.channelId)
      const hasCampaign = !!campaignByTwitchId
      const { streams } = await getYogsStream(input.channelId)
      let tabs: UserExtensionTab[] = []
      if (streams.length > 0) {
        tabs = ['user-schedule', 'charities', 'fundraisers', 'yogs']
      } else {
        tabs = ['yogs', 'charities', 'fundraisers']
      }
      const result = {
        hasCampaign: hasCampaign,
        hasSchedule: streams.length > 0,
        tabs: tabs,
      }
      await storeUserExtensionConfig(
        context.env.KV,
        input.channelId,
        result,
        300,
      )
      return result
    }

    const db = context.db

    // Determine the current campaign year from ConfigDO
    const ConfigDO = context.env!.ConfigDO
    const stub = ConfigDO.get(ConfigDO.idFromName('ConfigDO'))
    const year =
      (await stub.getNumberConfig('twitch-extension:config.year')) ??
      new Date().getUTCFullYear()

    console.log('user-config', 'year', year)

    const JJDO = context.env.JingleJamData
    const jjStub = JJDO.get(JJDO.idFromName('JJ_API_CACHE'))
    const campaignByTwitchId = await jjStub.getCampaignDisplay(input.channelId)
    const userId = await getUserIdByTwitchChannelId(db, input.channelId)

    // const x = await jjStub.getAllCampaignDisplay()
    // Check if JJ campaign exists for user/year

    console.log('user-config', 'userId', userId)

    let hasSchedule = false
    if (userId) {
      // Check if a primary & visible schedule exists for user/year
      const schedule = await db
        .select({ id: schedulesTable.id })
        .from(schedulesTable)
        .where(
          and(
            eq(schedulesTable.ownerId, userId),
            eq(schedulesTable.year, year),
            eq(schedulesTable.primary, true),
            eq(schedulesTable.visible, true),
          ),
        )
        .get()
      console.log('user-config', 'scheduleId', schedule?.id)
      hasSchedule = !!schedule
    }

    const hasCampaign = !!campaignByTwitchId

    let tabs: UserExtensionTab[] = []

    if (yogsMembers.includes(input.channelId)) {
      if (hasSchedule) {
        console.log('user-config', 'yogs-member', 'schedule')
        tabs = ['user-schedule', 'charities', 'fundraisers', 'yogs']
      } else {
        console.log('user-config', 'yogs-member', 'no-schedule')
        tabs = ['charities', 'fundraisers', 'yogs']
      }
    } else if (!hasSchedule && !hasCampaign) {
      console.log('user-config', 'no-schedule', 'no-campaign')
      tabs = ['charities', 'fundraisers']
    } else if (hasSchedule && hasCampaign) {
      console.log('user-config', 'schedule', 'campaign')
      tabs = ['user-schedule', 'charities', 'fundraisers']
    } else if (!hasSchedule && hasCampaign) {
      console.log('user-config', 'no-schedule', 'campaign')
      tabs = ['charities', 'fundraisers']
    } else if (hasSchedule && !hasCampaign) {
      console.log('user-config', 'schedule', 'no-campaign')
      tabs = ['user-schedule', 'charities', 'fundraisers']
    } else {
      console.log('user-config', 'unexpected')
      tabs = ['charities', 'fundraisers']
    }

    console.log('user-config', 'tabs', tabs)

    const result = {
      hasCampaign,
      hasSchedule,
      tabs,
    }

    await storeUserExtensionConfig(context.env.KV, input.channelId, result, 180)

    return result
  })

// List all campaigns from DO cache
const campaigns = os.campaignsContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(demo(demoCampaigns))
  .use(cached('jjLive', () => ''))
  .use(rateLimit)
  .handler(async ({ context }) => {
    const DO = context.env.JingleJamData
    const stubID = DO.idFromName('JJ_API_CACHE')
    const stub = DO.get(stubID)
    try {
      const campaignsDisplay: JJCampaignsTVType | undefined =
        await stub.getCampaignsDisplayAll()
      const liveLogins = await stub.getLiveLogins()
      const liveSet = new Set(
        (liveLogins ?? []).map((l: string) => l.toLowerCase()),
      )

      if (!campaignsDisplay || !Array.isArray(campaignsDisplay.campaigns)) {
        const dateStr = await stub.getDate()
        return { count: 0, campaigns: [], date: new Date(dateStr) }
      }

      // Merge latest live state into precomputed list, by the login in the channel URL: the
      // name is the display name, which need not match the login (F-104)
      const mergedList = campaignsDisplay.campaigns.map((item) => {
        if (item?.twitch) {
          const login = normalizeTwitchLogin(item.twitch.url)
          return withTwitchThumbnail({
            ...item,
            twitch: {
              ...item.twitch,
              isLive: login !== '' && liveSet.has(login),
            },
          })
        }
        return withTwitchThumbnail(item)
      })

      // Sort before the cut, so live and matched campaigns make the first 100
      const sortedList = sortCampaigns(mergedList).slice(0, 100)

      return {
        count: campaignsDisplay.count ?? sortedList.length,
        campaigns: sortedList,
        date: new Date(campaignsDisplay.date ?? new Date().toISOString()),
      }
    } catch (e) {
      throw e
    }
  })

// List all causes from DO cache
const causes = os.causesContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(demo(demoCauses))
  .use(cached('jjLive', (i: ExtensionInput) => i.channelId))
  .use(rateLimit)
  .handler(async ({ context, input }) => {
    const DO = context.env.JingleJamData
    const stubID = DO.idFromName('JJ_API_CACHE')
    const stub = DO.get(stubID)

    const campaign = await stub.getCampaignDisplay(input.channelId)

    // Prefer precomputed causes display from DO. Logos go out inline (see causeLogos.ts).
    const display = await stub.getCausesDisplay()
    const causesDisplay = display && {
      ...display,
      causes: await inlineCauseLogos(context.env.KV, display.causes),
    }
    if (causesDisplay) {
      if (!campaign) {
        return causesDisplay
      }

      const causeId = campaign.tiltifyCauseId
      console.log('causeId', causeId)
      if (!causeId) {
        return causesDisplay
      }

      const cause = causesDisplay.causes.find((c) => c.id === causeId)
      if (cause) {
        console.log('cause', cause)
        const otherCauses = causesDisplay.causes.filter((c) => c.id !== causeId)
        return {
          count: causesDisplay.count,
          causes: [cause, ...otherCauses],
        }
      }
      console.log('causesDisplay', causesDisplay)
      return causesDisplay
    }

    // Fallback: compute from raw data if precomputed display is unavailable
    const rawCauses = await stub.getCausesTV()
    const causes = rawCauses && (await inlineCauseLogos(context.env.KV, rawCauses))
    const usdRate = await stub.getDollarConversionRate()
    const eurRate = await stub.getGbpToEurRate()
    if (!causes) {
      return {
        count: 0,
        causes: [],
      }
    }

    if (campaign) {
      const causeId = campaign.tiltifyCauseId

      if (causeId) {
        const cause = causes.find((c) => c.id === causeId)
        if (cause) {
          const otherCauses = causes.filter((c) => c.id !== causeId)
          return {
            count: causes.length,
            causes: [cause, ...otherCauses],
          }
        }
      }
    }

    return {
      count: causes.length,
      causes: causes,
    }
  })

const overview = os.overviewContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  // Only yogs members see the Yogscast / Fundraisers split; every other channel (the demo channel
  // too) gets the total. Before `cached`, so all channels still share one edge cache and KV entry.
  .use(async ({ next }, input, output) => {
    const result = await next()
    if (yogsMembers.includes(input.channelId)) return result
    return output({
      ...result.output,
      raised: { total: result.output.raised.total },
    })
  })
  .use(demo(demoOverview))
  .use(cached('jjLive', () => ''))
  .use(rateLimit)
  .handler(async ({ context }) => {
    // The same overview for every channel. Try KV cache first
    const cached = await loadOverview(context.env.KV)
    if (cached) {
      return cached
    }

    const DO = context.env.JingleJamData
    const stubID = DO.idFromName('JJ_API_CACHE')
    const stub = DO.get(stubID)

    const usdRate = await stub.getDollarConversionRate()
    const eurRate = await stub.getGbpToEurRate()
    const raised = await stub.getRaised()
    const collections = await stub.getCollections()
    const donations = await stub.getDonations()
    const dateStr = await stub.getDate()

    const yogs = await stub.getCampaignByUserSlug('yogscast')
    const overview = {
      raised: {
        yogscast: yogs
          ? valueToCurrencies(yogs!.raised, usdRate, eurRate)
          : undefined,
        fundraisers: yogs
          ? valueToCurrencies(raised - yogs!.raised, usdRate, eurRate)
          : undefined,
        total: valueToCurrencies(raised, usdRate, eurRate),
      },
      collections: collections,
      donations: donations,
      date: new Date(dateStr),
    }

    await storeOverview(
      context.env.KV,
      overview,
      CACHE_POLICY.extensionOverview.ttl,
    )

    return overview
  })

const emptySchedule = (title: string): YogsScheduleOutput => {
  const now = new Date()
  return {
    title,
    start: now,
    end: now,
    initialDayIndex: 0,
    days: [],
    streams: [],
  }
}

// Maps a schedule from the `schedules` content collection to the extension's schedule shape.
// Built on every call (no KV): the content only changes on deploy and the edge cache sits in front.
// Empty when there is no schedule with that id.
async function scheduleForExtension(
  scheduleId: string,
  title: string,
): Promise<YogsScheduleOutput> {
  const schedule = await getEntry('schedules', scheduleId)
  if (!schedule) return emptySchedule(title)

  const outStreams: StreamType[] = []
  const days: YogsScheduleOutput['days'] = []

  // Traverse weeks -> days -> streams, resolving referenced entries via getEntry
  for (const week of schedule.data.weeks ?? []) {
    for (const dayRef of week.days ?? []) {
      const dayEntry = await getEntry(dayRef)
      if (!dayEntry) continue
      const day = dayEntry.data

      const dayStreams = day.streams ?? []
      const dayOutStreams: StreamType[] = []

      for (const s of dayStreams) {
        // Resolve creators referenced by the stream (if any)
        let creators: CreatorType[] | undefined
        // An untitled stream (content title is optional) is named after its first listed creator
        let mainCreatorName: string | undefined
        if (Array.isArray(s.creators) && s.creators.length > 0) {
          const list: CreatorType[] = []
          for (const cRef of s.creators) {
            const cEntry = await getEntry(cRef)
            if (!cEntry) continue
            const cd = cEntry.data
            const imageUrl = await extensionCreatorAvatar(cd)
            const links = cd.links?.filter((c) => c.type === 'twitch').at(0)
            const url: string = links?.url ?? ''
            const color: string = cd?.style?.primaryColor || '#000000'
            list.push({
              id: cEntry.id,
              name: cd?.name ?? '',
              url,
              imageUrl,
              color,
            })
          }
          mainCreatorName = list[0]?.name
          creators = list.toSorted((a, b) => a.name.localeCompare(b.name))
        }

        // Map VODs if present
        const vods = Array.isArray(s.vods)
          ? s.vods
              .filter((v) => v.type === 'twitch')
              .map((v) => ({ label: v?.label, link: v?.link }))
          : undefined

        // Colour of the stream from its start date
        const colorMap = getStreamColors(DateTime.fromJSDate(s.start))

        const mapped = {
          title: s.title ?? mainCreatorName ?? 'TBA',
          subtitle: s.subtitle,
          description: s.description,
          markdownDescription: s.markdownDescription,
          start: s.start,
          end: s.end,
          creators,
          vods,
          color: colorMap['500'],
        }
        dayOutStreams.push(mapped)
        outStreams.push(mapped)
      }
      const range = rangeFromData(dayOutStreams) || {
        start: dayOutStreams[0]?.start ?? new Date(),
        end: dayOutStreams[dayOutStreams.length - 1]?.end ?? new Date(),
      }
      dayOutStreams.sort((a, b) => a.start.getTime() - b.start.getTime())

      days.push({
        start: range.start,
        end: range.end,
        streams: dayOutStreams,
      })
    }
  }

  const range = rangeFromData(outStreams) || {
    start: new Date(),
    end: new Date(),
  }
  // The extension groups this list by day and expects it in start order
  outStreams.sort((a, b) => a.start.getTime() - b.start.getTime())

  // initialDayIndex: first day that hasn't fully ended yet; fallback to last day or 0
  const now = new Date()
  let initialDayIndex = days.findIndex((d) => now <= d.end)
  if (initialDayIndex === -1) {
    initialDayIndex = Math.max(0, days.length - 1)
  }

  return {
    title,
    start: range.start,
    end: range.end,
    initialDayIndex,
    days,
    streams: outStreams,
  }
}

const yogsSchedule = os.yogsScheduleContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 120,
    }),
  )
  .use(
    demo(async () =>
      demoSchedule(
        await scheduleForExtension(
          `${DEMO_YEAR}`,
          `Yogscast Jingle Jam ${DEMO_YEAR}`,
        ),
      ),
    ),
  )
  .use(cached('schedule', () => ''))
  .use(rateLimit)
  .handler(async ({ context }) => {
    // Resolve the current schedule year from the Config Durable Object
    const ConfigDO = context.env.ConfigDO
    const stubId = ConfigDO.idFromName('ConfigDO')
    const stub = ConfigDO.get(stubId)
    const year = await stub.getNumberConfig('twitch-extension:config.year')

    return scheduleForExtension(
      `${year ?? 2024}`,
      `Yogscast Jingle Jam ${year ?? 2024}`,
    )
  })

// Headliner schedule of the current year: content schedule `<year>-headliner`, same shape as the yogs schedule.
const headlinerSchedule = os.headlinerScheduleContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 120,
    }),
  )
  .use(
    demo(async () =>
      demoSchedule(
        await scheduleForExtension(
          `${DEMO_YEAR}-headliner`,
          `Yogscast Jingle Jam ${DEMO_YEAR} Headliners`,
        ),
      ),
    ),
  )
  .use(cached('schedule', () => ''))
  .use(rateLimit)
  .handler(async ({ context }) => {
    // Resolve the current schedule year from the Config Durable Object
    const ConfigDO = context.env.ConfigDO
    const stubId = ConfigDO.idFromName('ConfigDO')
    const stub = ConfigDO.get(stubId)
    const year = await stub.getNumberConfig('twitch-extension:config.year')

    return scheduleForExtension(
      `${year ?? 2024}-headliner`,
      `Yogscast Jingle Jam ${year ?? 2024} Headliners`,
    )
  })

// Resolve user by Twitch channel, return JJ campaign for current year
const userData = os.userDataContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(demo(demoUserData))
  .use(cached('jjLive', (i: ExtensionInput) => i.channelId, { negativeTtl: CACHE_POLICY.channelMap.negativeTtl }))
  .use(rateLimit)
  .use(dbMiddleware)
  .handler(async ({ context, input }) => {
    const ostofbot = '960814823'
    if (input.channelId === ostofbot) {
      return {
        campaign: {
          tiltifySlug: 'test',
          campaignName: 'Test Campaign',
          tiltifyUrl: 'https://jinglejam.tiltify.com',
          tiltifyName: 'ostofbot',
          avatar: 'https://assets.tiltify.com/assets/default-avatar.png',
          raised: {
            gbp: 300,
            gbpFormatted: '420',
            usd: 300,
            usdFormatted: '300',
            euro: 300,
            euroFormatted: '€300',
          },
          goal: {
            gbp: 0,
            gbpFormatted: '0',
            usd: 0,
            usdFormatted: '',
            euro: 0,
            euroFormatted: '€0',
          },
          twitch: {
            name: 'ostofbot',
            avatar:
              'https://static-cdn.jtvnw.net/user-default-pictures-uv/ce57700a-def9-11e9-842d-784f43822e80-profile_image-70x70.png',
            isLive: false,
            url: 'https://www.twitch.tv/ostofbot',
          },
        },
      }
    }

    const DO = context.env.JingleJamData
    const stubID = DO.idFromName('JJ_API_CACHE')
    const stub = DO.get(stubID)

    const cachedUserData = await loadUserData(context.env.KV, input.channelId)
    if (isCachedNotFound(cachedUserData)) {
      throw notFoundError(cachedUserData.message)
    }
    const userData = cachedUserData && withTwitchThumbnail(cachedUserData)
    if (userData) {
      if (userData.tiltifyCauseId) {
        // Logos go out inline (see causeLogos.ts); a cause stored before that is inlined on read.
        const cachedCause = await inlineCauseLogo(
          context.env.KV,
          await loadCause(context.env.KV, userData.tiltifyCauseId),
        )
        if (cachedCause) {
          return {
            campaign: userData,
            cause: cachedCause,
          }
        }
        const cause = await inlineCauseLogo(
          context.env.KV,
          await stub.getTVCause(userData.tiltifyCauseId),
        )
        if (cause) {
          await storeCause(context.env.KV, cause)
        }
        return {
          campaign: userData,
          cause: cause,
        }
      }

      return { campaign: userData }
    }

    // const db = context.db

    /*
    const { camp } = await getCampaignByTwitchChannelId(
      input.channelId,
      context.env,
      db,
    )

    if (!camp) {
      throw new ORPCError('NOT_FOUND', { message: 'JJ campaign not found' })
    }*/

    const display = await stub.getCampaignDisplay(input.channelId)
    const campaign = display && withTwitchThumbnail(display)

    if (!campaign) {
      await storeNotFound(
        context.env.KV,
        input.channelId,
        'user-data',
        undefined,
        CACHE_POLICY.extensionUserData.negativeTtl,
      )
      throw notFoundError()
    }

    await storeUserData(
      context.env.KV,
      input.channelId,
      campaign,
      CACHE_POLICY.extensionUserData.ttl,
    )

    const causeId = campaign.tiltifyCauseId
    if (causeId) {
      const cachedCause = await inlineCauseLogo(
        context.env.KV,
        await loadCause(context.env.KV, causeId),
      )
      if (cachedCause) {
        return {
          campaign,
          cause: cachedCause,
        }
      }
      const cause = await inlineCauseLogo(context.env.KV, await stub.getTVCause(causeId))
      if (cause) {
        await storeCause(context.env.KV, cause)
      }
      return {
        campaign,
        cause,
      }
    }

    return { campaign }
  })

async function getYogsStream(channelId: string): Promise<{
  streams: StreamTVType[]
  twitchUser?: ContentTwitchUser
  creator?: ContentCreator
}> {
  if (yogsMembers.includes(channelId)) {
    const twitchUserCollection = await getCollection('twitchUser')
    const twitchUserEntries = await getEntries(twitchUserCollection)

    const twitchUser = twitchUserEntries.find((u) => u.data.id === channelId)

    if (twitchUser === undefined) {
      console.warn('yogs twitch channel not found')
      return {
        streams: [],
      }
    }

    const creatorCollection = await getCollection('creators')
    const creatorsEntries = await getEntries(creatorCollection)
    const creator = creatorsEntries.find((c) => {
      return c.data?.twitchUser?.id === twitchUser.id
    })

    if (creator === undefined) {
      console.warn('yogs creator not found')
      return {
        streams: [],
        twitchUser: twitchUser.data,
      }
    }

    const yogsSchedule = await getScheduleFromContentForCreator(
      '2025',
      creator.id,
    )
    const streams = []
    for (const s of yogsSchedule.streams) {
      const lst = []
      if (s.subtitle) {
        lst.push(s.subtitle)
      }
      if (s.description) {
        lst.push(s.description)
      }
      const desc = lst.join(' - ')
      const creators = s.creators
        ? await Promise.all(
            s.creators.map(async (c) => ({
              ...c,
              imageUrl: await extensionCreatorAvatarById(c.id, c.imageUrl),
            })),
          )
        : undefined
      streams.push({
        title: s.title,
        subtitle: 'Watch on the Yogscast channel',
        description: desc,
        markdownDescription: s.markdownDescription,
        start: s.start,
        end: s.end,
        creators: creators?.toSorted((a, b) => a.name.localeCompare(b.name)),
        vods: s.vods,
        color: s.color,
      })
    }
    return {
      streams,
      twitchUser: twitchUser.data,
      creator: creator.data,
    }
  }

  return {
    streams: [],
  }
}

// Resolve user's primary schedule and upcoming streams
const userSchedule = os.userScheduleContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(demo(demoUserSchedule))
  .use(cached('schedule', (i: ExtensionInput) => i.channelId))
  .use(rateLimit)
  .use(dbMiddleware)
  .handler(async ({ context, input }) => {
    const userSchedule = await loadUserSchedule(context.env.KV, input.channelId)
    if (isCachedNotFound(userSchedule)) {
      throw notFoundError(userSchedule.message)
    }
    if (userSchedule) {
      return userSchedule
    }
    const notFound = async (message: string) => {
      await storeNotFound(
        context.env.KV,
        input.channelId,
        'user-schedule',
        message,
        CACHE_POLICY.extensionUserSchedule.negativeTtl,
      )
      return notFoundError(message)
    }

    const db = context.db

    const yogsStreams = await getYogsStream(input.channelId)

    // find twitch channel
    const userId = await getUserIdByTwitchChannelId(db, input.channelId)

    if (!userId) {
      const streams = yogsStreams.streams
      if (streams.length > 0) {
        const range = rangeFromData(streams) || {
          start: streams[0]!.start,
          end: streams[streams.length - 1]!.end,
        }
        const result = {
          title: yogsStreams.creator
            ? `${yogsStreams.creator.name} Schedule`
            : 'Schedule',
          start: range.start,
          end: range.end,
          streams: streams,
        }
        await storeUserSchedule(
          context.env.KV,
          input.channelId,
          result,
          CACHE_POLICY.extensionUserSchedule.ttl,
        )
        return result
      }

      throw await notFound('Twitch channel not found')
    }

    const ConfigDO = context.env!.ConfigDO
    const stub = ConfigDO.get(ConfigDO.idFromName('ConfigDO'))
    const year =
      (await stub.getNumberConfig('twitch-extension:config.year')) ??
      new Date().getUTCFullYear()

    const schedule = await db
      .select({ id: schedulesTable.id, title: schedulesTable.title })
      .from(schedulesTable)
      .where(
        and(
          eq(schedulesTable.ownerId, userId),
          eq(schedulesTable.year, year),
          eq(schedulesTable.primary, true),
          eq(schedulesTable.visible, true),
        ),
      )
      .get()

    if (!schedule) throw await notFound('No schedule for user/year')

    const now = new Date()
    const streams = await db
      .select({
        id: streamsTable.id,
        scheduleId: streamsTable.scheduleId,
        title: streamsTable.title,
        subtitle: streamsTable.subtitle,
        description: streamsTable.description,
        start: streamsTable.start,
        end: streamsTable.end,
      })
      .from(streamsTable)
      .where(
        and(
          eq(streamsTable.scheduleId, schedule.id),
          eq(streamsTable.visible, true),
          // gte(streamsTable.end, now),
        ),
      )
      .orderBy(streamsTable.start)
      .all()

    if (streams.length === 0) {
      const now = new Date()
      const empty = { title: schedule.title, start: now, end: now, streams: [] }
      // Short like a NOT_FOUND: the first stream should show up soon.
      await storeUserSchedule(
        context.env.KV,
        input.channelId,
        empty,
        CACHE_POLICY.extensionUserSchedule.negativeTtl,
      )
      return empty
    }

    // Load participants per stream and map to creators
    const creatorsByKey = new Map<string, any[]>()
    for (const s of streams) {
      const parts = await db
        .select({
          userId: userDisplayView.userId,
          username: userDisplayView.username,
          profileImage: userDisplayView.profileImage,
          primaryColor: userDisplayView.primaryColor,
          twitchLogin: userDisplayView.twitchLogin,
        })
        .from(streamParticipantsTable)
        .innerJoin(
          userDisplayView,
          eq(streamParticipantsTable.userId, userDisplayView.userId),
        )
        .where(
          and(
            eq(streamParticipantsTable.scheduleId, s.scheduleId),
            eq(streamParticipantsTable.streamId, s.id),
          ),
        )
        .all()
      creatorsByKey.set(`${s.scheduleId}-${s.id}`, parts)
    }

    const out = streams.map((s) => {
      const key = `${s.scheduleId}-${s.id}`
      const creators = (creatorsByKey.get(key) ?? []).map((u) => ({
        id: String(u.userId),
        name: u.username,
        url: u.twitchLogin ? `https://twitch.tv/${u.twitchLogin}` : '',
        imageUrl: twitchThumbnail(u.profileImage) ?? undefined,
        color: u.primaryColor ?? '#000000',
      })).toSorted((a,b) => a.name.localeCompare(b.name))
      const colorMap = getStreamColors(DateTime.fromJSDate(s.start as any))
      return {
        title: s.title,
        subtitle: s.subtitle ?? undefined,
        description: s.description ?? undefined,
        start: s.start,
        end: s.end,
        creators,
        color: colorMap['500'],
      }
    })

    const finalStreams = [...out, ...yogsStreams.streams].toSorted((a, b) => {
      return a.end.getTime() - b.end.getTime()
    })

    const range = rangeFromData(out) || {
      start: finalStreams[0]!.start,
      end: finalStreams[finalStreams.length - 1]!.end,
    }
    const result = {
      title: schedule.title,
      start: range.start,
      end: range.end,
      streams: finalStreams,
    }
    await storeUserSchedule(
      context.env.KV,
      input.channelId,
      result,
      CACHE_POLICY.extensionUserSchedule.ttl,
    )
    return result
  })

// Find user friends
const userRelations = os.userRelationsContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(cached('team', (i: ExtensionInput) => i.channelId))
  .use(rateLimit)
  .use(dbMiddleware)
  .handler(async ({ context, input }) => {
    const relations = await loadUserRelations(context.env.KV, input.channelId)

    if (relations) {
      return relations
    }

    const db = context.db
    // find twitch channel
    const userId = await getUserIdByTwitchChannelId(db, input.channelId)

    if (!userId) {
      throw new ORPCError('NOT_FOUND', { message: 'Twitch channel not found' })
    }

    const rows = await db
      .select({
        fromUserId: friendsTable.fromUserId,
        toUserId: friendsTable.toUserId,
      })
      .from(friendsTable)
      .where(
        or(
          eq(friendsTable.fromUserId, userId),
          eq(friendsTable.toUserId, userId),
        ),
      )
      .all()

    const friendIds = Array.from(
      new Set(
        rows.map((r) => (r.fromUserId === userId ? r.toUserId : r.fromUserId)),
      ),
    )

    if (friendIds.length === 0) return { friends: [] }

    const friends = await db
      .select({
        userId: userDisplayView.userId,
        primaryLiveStream: userDisplayView.primaryLiveStream,
        createdAt: userDisplayView.createdAt,
        username: userDisplayView.username,
        profileImage: userDisplayView.profileImage,
        twitchLogin: userDisplayView.twitchLogin,
        tiltifySlug: userDisplayView.tiltifySlug,
        tiltifyUrl: userDisplayView.tiltifyUrl,
        primaryColor: userDisplayView.primaryColor,
        accentColor: userDisplayView.accentColor,
      })
      .from(userDisplayView)
      .where(inArray(userDisplayView.userId as any, friendIds as any))
      .all()

    // Cast createdAt to Date
    const mapped = friends.map((f) => ({
      ...f,
      profileImage: twitchThumbnail(f.profileImage),
      createdAt: f.createdAt as any,
    }))
    const result = { friends: mapped }

    await storeUserRelations(context.env.KV, input.channelId, result, 600)

    return result
  })

// Related schedule via teams: next 3 streams across user's teams
const userRelatedSchedule = os.userRelatedScheduleContract
  .use(
    cacheMiddleware({
      maxAge: 60,
      sMaxAge: 60,
      staleWhileRevalidate: 30,
    }),
  )
  .use(cached('upcoming', (i: ExtensionInput) => i.channelId, { negativeTtl: CACHE_POLICY.channelMap.negativeTtl }))
  .use(rateLimit)
  .use(dbMiddleware)
  .handler(async ({ context, input }) => {
    const related = await loadUserRelatedSchedule(
      context.env.KV,
      input.channelId,
    )

    if (related) {
      return related
    }

    const db = context.db
    // find twitch channel
    const userId = await getUserIdByTwitchChannelId(db, input.channelId)

    if (!userId) {
      throw new ORPCError('NOT_FOUND', { message: 'Twitch channel not found' })
    }

    // find all teams the user is part of
    const myTeams = await db
      .select({ teamId: teamMembersTable.teamId })
      .from(teamMembersTable)
      .where(eq(teamMembersTable.userId, userId))
      .all()

    if (myTeams.length === 0) return { teams: { streams: [] } }

    const teamIds = myTeams.map((t) => t.teamId)

    // get all users who are members of these teams (including self)
    const members = await db
      .select({ userId: teamMembersTable.userId })
      .from(teamMembersTable)
      .where(inArray(teamMembersTable.teamId, teamIds))
      .all()

    const userIds = Array.from(new Set(members.map((m) => m.userId)))

    const ConfigDO = context.env!.ConfigDO
    const stub = ConfigDO.get(ConfigDO.idFromName('ConfigDO'))
    const year =
      (await stub.getNumberConfig('twitch-extension:config.year')) ??
      new Date().getUTCFullYear()

    const now = new Date()
    const upcoming = await db
      .select({
        id: streamsTable.id,
        scheduleId: streamsTable.scheduleId,
        title: streamsTable.title,
        subtitle: streamsTable.subtitle,
        description: streamsTable.description,
        start: streamsTable.start,
        end: streamsTable.end,
      })
      .from(streamsTable)
      .innerJoin(schedulesTable, eq(streamsTable.scheduleId, schedulesTable.id))
      .where(
        and(
          inArray(schedulesTable.ownerId, userIds),
          eq(schedulesTable.year, year),
          eq(schedulesTable.visible, true),
          eq(schedulesTable.primary, true),
          gte(streamsTable.start, now),
        ),
      )
      .orderBy(streamsTable.start)
      .all()

    const limited = upcoming.slice(0, 3)

    const creatorsByKey = new Map<string, any[]>()
    for (const s of limited) {
      const parts = await db
        .select({
          userId: userDisplayView.userId,
          username: userDisplayView.username,
          profileImage: userDisplayView.profileImage,
          primaryColor: userDisplayView.primaryColor,
          twitchLogin: userDisplayView.twitchLogin,
        })
        .from(streamParticipantsTable)
        .innerJoin(
          userDisplayView,
          eq(streamParticipantsTable.userId, userDisplayView.userId),
        )
        .where(
          and(
            eq(streamParticipantsTable.scheduleId, s.scheduleId),
            eq(streamParticipantsTable.streamId, s.id),
          ),
        )
        .all()
      creatorsByKey.set(`${s.scheduleId}-${s.id}`, parts)
    }

    const mapped = limited.map((s) => {
      const key = `${s.scheduleId}-${s.id}`
      const creators = (creatorsByKey.get(key) ?? []).map((u) => ({
        id: String(u.userId),
        name: u.username,
        url: u.twitchLogin ? `https://twitch.tv/${u.twitchLogin}` : '',
        imageUrl: twitchThumbnail(u.profileImage) ?? undefined,
        color: u.primaryColor ?? '#000000',
      }))
      const colorMap = getStreamColors(DateTime.fromJSDate(s.start as any))
      return {
        title: s.title,
        subtitle: s.subtitle ?? undefined,
        description: s.description ?? undefined,
        start: s.start as any,
        end: s.end as any,
        creators,
        color: colorMap['500'],
      }
    })

    const result = { teams: { streams: mapped } }

    await storeUserRelatedSchedule(context.env.KV, input.channelId, result, 600)

    return result
  })

export const twitchExtensionRouter = {
  extensionConfig,
  userExtensionConfig,
  campaigns,
  causes,
  overview,
  yogsSchedule,
  headlinerSchedule,
  userData,
  userSchedule,
  userRelations,
  userRelatedSchedule,
}

// {"year":2024,"showYogsSchedule":true,"showCharities":true,"showFundraisers":true,"refreshInterval":{"yogsSchedule":600000,"charities":60000,"fundraisers":60000},"donationLink":{"url":"","visible":true,"text":"Donate"},"donationTrackerUrl":"","timestamp":"2025-10-27T11:01:56.994Z"}
