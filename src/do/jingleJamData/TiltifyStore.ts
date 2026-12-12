import { getDB } from '../../lib/db/db.ts'
import type {
  JingleJamCampaignsResponse,
  JingleJamResponse,
  JJCampaign,
  JJCause,
  JJCollections,
} from '../types/JJAPIModel.ts'
import { TiltifyAPI, type TiltifyUserData } from '../../lib/TiltifyAPI.ts'
import { jjCampaign, jjCauses } from '../../lib/db/schema/jj-api-schema.ts'
import type { BatchItem } from 'drizzle-orm/batch'
import { and, eq, getTableColumns } from 'drizzle-orm'
import { accounts } from '../../lib/db/schema/auth-schema.ts'
import { twitchChannelSchema } from '../../lib/db/schema/twitch-channel-schema.ts'
import { loggableError } from '../../lib/db/loggableError.ts'
import {
  normalizeTwitchLogin,
  tiltifySlugToTwitchLoginMap,
} from '../utils/twitchLogins.ts'
import { chunk } from '../utils/chunk.ts'
import { sameJson } from '../utils/sameJson.ts'
import { putChanged } from '../utils/putChanged.ts'
import type { CurrencyStore } from './CurrencyStore.ts'

const MAX_BOUND_PARAMS = 100
// DO storage `delete(keys)` takes at most 128 keys per call.
const MAX_KEYS_PER_DELETE = 128

// Keys of the jj_causes (cause id) and jj_campaign (user slug) rows already inserted for `year`.
const INSERTED_KEY = 'd1:jj:inserted'
type InsertedRows = { year: number; causes: string[]; campaigns: string[] }

// Event year of the stored campaigns (F-98).
const CAMPAIGNS_YEAR_KEY = 'campaigns:year'
const CAMPAIGN_KEY_PREFIXES = [
  'campaign:api:',
  'campaign-goal:api:',
  'campaign-previous-goal:api:',
]

// A JJ API cause plus the event year it was stored for (absent on causes stored before the stamp).
export type StoredCause = JJCause & { year?: number }

// Tiltify profile lookups in flight at once in loadAllTiltifySocials.
const SOCIALS_CONCURRENCY = 6
// Site accounts' linked Twitch channels by Tiltify slug, refreshed by loadAllTiltifySocials.
const ACCOUNT_TWITCH_KEY = 'socials:accountTwitch'

// The normalized login of a Twitch link, or '' unless it is a well-formed login. Tiltify socials
// are free text, and the live check joins logins into one Helix query per 50 unencoded: one
// malformed value fails the whole batch (F-104). A leading "@" is dropped ("@name").
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/
function twitchLoginOrEmpty(value: string | undefined | null) {
  const login = normalizeTwitchLogin(value).replace(/^@/, '')
  return TWITCH_LOGIN.test(login) ? login : ''
}

// A site account's linked Twitch channel (twitch_channels row); `login` is normalized.
export type AccountTwitchChannel = {
  id: string
  login: string
  displayName: string
  profileImageUrl: string | null
}

// Source-of-truth cache for Jingle Jam API data: campaigns, causes, event
// metadata, per-campaign goal tracking and Tiltify user/social records. Also
// persists derived rows to D1.
//
// Owns storage keys: `campaign:api:*`, `campaign-goal:api:*`,
// `campaign-previous-goal:api:*`, `cause:raw:*`, `socials:tiltify`, `socials:accountTwitch`,
// `strarr:tiltify:socials:twitch`, `d1:jj:inserted`, `campaigns:year`, and event metadata (`date`, `event:year`,
// `raised`, `collections`, `donations`).
export class TiltifyStore {
  constructor(
    private storage: DurableObjectStorage,
    private env: Env,
    private currency: CurrencyStore,
  ) {}

  // --- Causes ---
  // Cause keys are never deleted, so last year's causes stay in storage; each is stamped with
  // the event year it came in with so readers can keep to one year.
  public async setCauses(causes: JJCause[], year: number) {
    const entries: Record<string, StoredCause> = {}
    for (const c of causes) entries[this.causeKey(c.id)] = { ...c, year }
    await putChanged(this.storage, entries)
  }

  public getCause(causeId: string) {
    return this.storage.get(this.causeKey(causeId)) as Promise<
      StoredCause | undefined
    >
  }

  public async getCauses() {
    const map = (await this.storage.list({ prefix: 'cause:raw:' })) as Map<
      string,
      unknown
    >
    return Array.from(map.values()) as StoredCause[]
  }

  // --- Campaigns ---
  public async setCampaign(campaign: JJCampaign) {
    await this.storage.put(this.campaignKeyId(campaign.id), campaign)
    await this.storage.put(this.campaignKey(campaign.id), campaign)
  }

  public async setCampaigns(campaigns: JJCampaign[]) {
    const entries: Record<string, JJCampaign> = {}
    for (const c of campaigns) {
      entries[this.campaignKeyId(c.id)] = c
      entries[this.campaignKey(c.slug)] = c
      entries[this.campaignKeyUserSlug(c.user.slug)] = c
    }
    await putChanged(this.storage, entries)
  }

  // A creator's campaign by their Tiltify user slug (what the overlays pass as `user`), else by
  // campaign id. Not by campaign slug: that read missed the creator's own campaign and could
  // return another creator's whose campaign slug equals this user slug (F-103).
  public async getCampaign(userRef: string) {
    if (!userRef) return undefined
    const campaign = await this.storage.get<JJCampaign>(
      this.campaignKeyUserSlug(userRef),
    )
    if (campaign) {
      return campaign
    }
    return this.storage.get(this.campaignKeyId(userRef)) as Promise<
      JJCampaign | undefined
    >
  }

  public getCampaignBySlug(slug: string) {
    return this.storage.get(`campaign:slug:${slug}`) as Promise<
      JJCampaign | undefined
    >
  }

  public getCampaignByUserSlug(slug: string) {
    return this.storage.get(`campaign:api:user-slug:${slug}`) as Promise<
      JJCampaign | undefined
    >
  }

  // By id: campaign slugs are only unique per Tiltify user, so slug keys of different users'
  // campaigns ("jingle-jam-2026") overwrite each other and listing them drops campaigns (F-103).
  // In slug order (then id), as the slug listing returned them.
  public async getCampaigns() {
    const map = (await this.storage.list({
      prefix: 'campaign:api:id:',
    })) as Map<string, unknown>
    return (Array.from(map.values()) as JJCampaign[]).sort(
      (a, b) =>
        (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
  }

  public async getCampaignsForCause(causeId: string) {
    const campaigns = await this.getCampaigns()
    return campaigns.filter((c) => c.causeId === causeId)
  }

  public async fetchCampaigns(
    limit: number,
    offset: number,
  ): Promise<JingleJamCampaignsResponse> {
    const res = await fetch(
      this.env.JJ_DASHBOARD_URL +
        '/api/campaigns?' +
        'limit=' +
        limit +
        '&offset=' +
        offset,
    )
    if (!res.ok) {
      throw new Error(
        `Failed to fetch JingleJam campaigns: ${res.status} ${res.statusText}`,
      )
    }
    return (await res.json()) as JingleJamCampaignsResponse
  }

  public async refreshAllCampaigns() {
    const limit = 100
    let offset = 0
    const all: JJCampaign[] = []

    try {
      while (true) {
        const batch = (await this.fetchCampaigns(limit, offset)).campaigns

        if (!Array.isArray(batch) || batch.length === 0) break

        all.push(...batch)

        // If we received fewer than limit items, we've reached the end
        if (batch.length < limit) break

        offset += limit
      }
      console.log('refreshAllCampaigns', 'all', all.length)
      await this.setCampaigns(all)
      await this.updateGoalsAfterSetCampaigns(all)
      // Only after a complete fetch: a partial one (catch below) doesn't say which campaigns are gone.
      await this.deleteUnlistedCampaigns(all)
      await this.updateCampaignsYear(all.length === 0)
    } catch (e) {
      console.error('refreshAllCampaigns failed', e)
      // Best-effort: still persist whatever we have
      if (all.length > 0) {
        try {
          await this.setCampaigns(all)
          await this.updateGoalsAfterSetCampaigns(all)
        } catch (e2) {
          console.error('refreshAllCampaigns setCampaigns partial failed', e2)
        }
      }
    }
  }

  // An empty list under a new event year means "no campaigns yet": drop last year's (F-98).
  // Without a marker, only before the event (raised 0), so a mid-event glitch keeps the goals.
  private async updateCampaignsYear(listIsEmpty: boolean) {
    const year = await this.getEventYear()
    if (year === undefined) return
    const storedYear = await this.storage.get<number>(CAMPAIGNS_YEAR_KEY)
    if (storedYear === year) return

    if (listIsEmpty) {
      const yearChanged =
        storedYear !== undefined || (await this.getRaised()) === 0
      if (!yearChanged) return
      await this.deleteAllCampaigns()
      const inserted = await this.storage.get<InsertedRows>(INSERTED_KEY)
      if (inserted?.year === year && inserted.campaigns.length > 0) {
        await this.storage.put(INSERTED_KEY, { ...inserted, campaigns: [] })
      }
    }
    await this.storage.put(CAMPAIGNS_YEAR_KEY, year)
  }

  // By prefix: goal keys can outlive their campaign.
  private async deleteAllCampaigns() {
    for (const prefix of CAMPAIGN_KEY_PREFIXES) {
      const keys = Array.from((await this.storage.list({ prefix })).keys())
      for (const batch of chunk(keys, MAX_KEYS_PER_DELETE)) {
        await this.storage.delete(batch)
      }
    }
  }

  // Campaign and goal keys are written per id, slug and user slug, so a campaign the JJ API no
  // longer lists (last year's, a deleted one) would stay in storage forever (F-89). Deletes every
  // such key that `listed` doesn't write. An empty list deletes nothing: the tracker never serves
  // an empty list in place of a filled one, so that is a failed load, not "no campaigns".
  private async deleteUnlistedCampaigns(listed: JJCampaign[]) {
    if (listed.length === 0) return
    const keep = new Set(listed.flatMap((c) => this.campaignKeys(c)))
    const stale = (await this.getCampaigns())
      .flatMap((c) => this.campaignKeys(c))
      .filter((k) => !keep.has(k))
    for (const keys of chunk([...new Set(stale)], MAX_KEYS_PER_DELETE)) {
      await this.storage.delete(keys)
    }
  }

  private campaignKeys(c: JJCampaign) {
    const refs = [
      [this.campaignKeyId, c.id],
      [this.campaignKey, c.slug],
      [this.campaignKeyUserSlug, c.user?.slug],
      [this.campaignGoalKeyId, c.id],
      [this.campaignGoalKey, c.slug],
      [this.campaignGoalKeyUserSlug, c.user?.slug],
      [this.campaignPreviousGoalKeyId, c.id],
      [this.campaignPreviousGoalKey, c.slug],
      [this.campaignPreviousGoalKeyUserSlug, c.user?.slug],
    ] as const
    return refs.flatMap(([key, ref]) => (ref ? [key(ref)] : []))
  }

  public getEventYear() {
    return this.storage.get<number>('event:year')
  }

  // Refresh causes + event metadata from the JJ API. Pushes the USD conversion
  // rate to the CurrencyStore (custodian of that rate).
  public async refresh() {
    const res = await fetch(this.env.JJ_DASHBOARD_URL + '/api/tiltify')
    if (!res.ok) {
      throw new Error(
        `Failed to fetch JingleJam data: ${res.status} ${res.statusText}`,
      )
    }

    const data = (await res.json()) as JingleJamResponse

    // Update DO storage (granular)
    try {
      await this.setCauses(data.causes, data.event.year)
    } catch (e) {
      console.error('setCauses', e)
    }

    // Store event metadata in a single batched write
    try {
      await putChanged(this.storage, {
        'date': data.date,
        'event:year': data.event.year,
        'raised': data.raised,
        'collections': data.collections,
        'donations': data.donations,
      })
    } catch (e) {
      console.error('put metadata', e)
    }

    // The USD rate piggy-backs on the JJ response but is owned by CurrencyStore.
    try {
      await this.currency.setDollarConversionRate(data.dollarConversionRate)
    } catch (e) {
      console.error('setDollarConversionRate', e)
    }
  }

  // jj_causes / jj_campaign are insert-only (ON CONFLICT DO NOTHING, and no live reader: F-34), so
  // a row never has to be sent twice. `d1:jj:inserted` remembers the keys already in D1 for the
  // event year, and a refresh inserts only the others (BG-1): in steady state no statement at all.
  // `resend` forgets them first and sends every row again (the admin full refresh).
  public async insertIntoDB({ resend = false } = {}) {
    const year = await this.storage.get<number>('event:year')
    if (year === undefined) {
      console.error('insertIntoDB', 'no event year yet')
      return
    }
    const stored = resend
      ? undefined
      : await this.storage.get<InsertedRows>(INSERTED_KEY)
    const inserted: InsertedRows =
      stored?.year === year ? stored : { year, causes: [], campaigns: [] }
    const causeIds = new Set(inserted.causes)
    const userSlugs = new Set(inserted.campaigns)

    const causes = (await this.getCauses()).filter((c) => !causeIds.has(c.id))
    const campaigns = (await this.getCampaigns()).filter(
      (c) => !userSlugs.has(c.user.slug),
    )
    if (causes.length === 0 && campaigns.length === 0) return

    try {
      const db = getDB(this.env)

      const causeRows = causes.map((cause) => ({
        id: cause.id,
        year,
        name: cause.name,
        logo: cause.logo,
        description: cause.description,
        url: cause.url,
        donateUrl: cause.donateUrl,
        raised: cause.raised,
      }))

      const tiltifyUsers = await this.getTiltifyUsersMap()

      const getLivestream = (slug: string) => {
        const user = tiltifyUsers.get(slug)
        if (!user)
          return {
            channel: '',
            type: '',
          }
        const twitch =
          tiltifySlugToTwitchLoginMap.get(slug) ?? user.social.twitch
        if (twitch) {
          return {
            channel: normalizeTwitchLogin(twitch),
            type: 'twitch',
          }
        }
        if (user.social.youtube) {
          return {
            channel: user.social.youtube,
            type: 'youtube',
          }
        }
      }

      const campaignRows = campaigns.map((c) => ({
        year,
        causeId: c.causeId || null,
        name: c.name,
        description: c.description,
        slug: c.slug,
        url: c.url,
        startTime: c.startTime ?? '',
        raised: c.raised,
        goal: c.goal,
        livestream: getLivestream(c.user.slug),
        userName: c.user.name,
        userSlug: c.user.slug,
        userAvatar: c.user.avatar,
        userUrl: c.user.url,
      }))

      // Each row binds at most one parameter per column; D1 allows 100 per statement.
      const rowsPerStatement = (table: typeof jjCauses | typeof jjCampaign) =>
        Math.floor(
          MAX_BOUND_PARAMS / Object.keys(getTableColumns(table)).length,
        )

      const statements: BatchItem<'sqlite'>[] = [
        ...chunk(causeRows, rowsPerStatement(jjCauses)).map((rows) =>
          db.insert(jjCauses).values(rows).onConflictDoNothing(),
        ),
        ...chunk(campaignRows, rowsPerStatement(jjCampaign)).map((rows) =>
          db.insert(jjCampaign).values(rows).onConflictDoNothing(),
        ),
      ]

      // One round trip; the batch is a transaction, so either all rows are in D1 or none.
      const [first, ...rest] = statements
      await db.batch([first, ...rest])

      await this.storage.put(INSERTED_KEY, {
        year,
        causes: [...causeIds, ...causes.map((c) => c.id)],
        campaigns: [...userSlugs, ...campaigns.map((c) => c.user.slug)],
      } satisfies InsertedRows)
    } catch (e) {
      console.error('db.batch persist JJ data', e)
    }
  }

  // --- Event metadata getters ---
  public async getRaised() {
    const raised = await this.storage.get<number>('raised')
    return raised ?? 0
  }

  public async getCollections() {
    const collections = await this.storage.get<JJCollections>('collections')
    return collections ?? { redeemed: 0, total: 0 }
  }

  public async getDonations() {
    const donations = await this.storage.get<number>('donations')
    return donations ?? 0
  }

  public async getDate() {
    const donations = await this.storage.get<string>('date')
    return donations ?? new Date().toISOString()
  }

  // --- Goals ---
  public async getGoalByUserSlug(slug: string): Promise<number> {
    const value = await this.storage.get<number>(
      this.campaignGoalKeyUserSlug(slug),
    )
    return value ?? 0
  }

  public async getPreviousGoalByUserSlug(slug: string): Promise<number> {
    const value = await this.storage.get<number>(
      this.campaignPreviousGoalKeyUserSlug(slug),
    )
    return value ?? 0
  }

  private async updateGoalsAfterSetCampaigns(campaigns: JJCampaign[]) {
    const writes: Record<string, number> = {}

    for (const c of campaigns) {
      const id = c.id
      const slug = c.slug
      const userSlug = c.user?.slug
      const newGoal = c.goal

      // Read the canonical current goal by id; we will write all variants
      const current = await this.storage.get<number>(this.campaignGoalKeyId(id))

      if (typeof current === 'number') {
        if (current !== newGoal) {
          // shift current -> previous for all refs, then set new current for all refs
          writes[this.campaignPreviousGoalKeyId(id)] = current
          writes[this.campaignGoalKeyId(id)] = newGoal

          if (slug) {
            writes[this.campaignPreviousGoalKey(slug)] = current
            writes[this.campaignGoalKey(slug)] = newGoal
          }
          if (userSlug) {
            writes[this.campaignPreviousGoalKeyUserSlug(userSlug)] = current
            writes[this.campaignGoalKeyUserSlug(userSlug)] = newGoal
          }
        }
        // unchanged: no writes
      } else {
        // First time: initialize current for all refs; do not set previous
        writes[this.campaignGoalKeyId(id)] = newGoal
        if (slug) writes[this.campaignGoalKey(slug)] = newGoal
        if (userSlug) writes[this.campaignGoalKeyUserSlug(userSlug)] = newGoal
      }
    }

    if (Object.keys(writes).length > 0) {
      await this.storage.put(writes)
    }
  }

  // --- Tiltify socials / users ---
  // One profile per campaign owner, a few requests at a time: all at once (~350 during the event)
  // lost profiles to failed requests, and the extension then had no Twitch link for them (F-104).
  // A failed lookup keeps the owner's stored profile; owners without a campaign are dropped.
  public async loadAllTiltifySocials() {
    const slugs = [
      ...new Set(
        (await this.getCampaigns())
          .map((c) => c.user?.slug)
          .filter((s): s is string => Boolean(s)),
      ),
    ]
    await this.loadAccountTwitchChannels()
    const api = new TiltifyAPI(this.env)
    const token = await api.getAppToken()
    if (!token) {
      console.error('loadAllTiltifySocials', 'no token')
      return
    }
    const previous = await this.getTiltifyUsersMap()
    const users: TiltifyUserData[] = []
    const failed: Record<string, number> = {}
    for (const batch of chunk(slugs, SOCIALS_CONCURRENCY)) {
      const results = await Promise.all(
        batch.map((slug) => api.getUserBySlug(slug, token)),
      )
      results.forEach((r, i) => {
        if (r.ok) {
          users.push(r.user.data)
          return
        }
        failed[r.status] = (failed[r.status] ?? 0) + 1
        const kept = previous.get(batch[i]!)
        if (kept) users.push(kept)
      })
    }
    await this.storage.put('socials:tiltify', users)

    const socials = users
      .map((u) => u.social?.twitch)
      .filter((s) => s !== undefined)
    const twitch = socials
      .map((s) => normalizeTwitchLogin(s))
      .filter((s) => s.length > 0)

    await this.storage.put('strarr:tiltify:socials:twitch', twitch)
    console.log('loadAllTiltifySocials', {
      owners: slugs.length,
      stored: users.length,
      failedByStatus: failed,
      twitch: twitch.length,
      // Twitch links that aren't a login (free text): no link in the extension, not polled
      twitchMalformed: socials.filter((s) => s.trim() && !twitchLoginOrEmpty(s))
        .length,
    })
  }

  public getTiltifyUsers() {
    return this.storage.get<TiltifyUserData[]>('socials:tiltify')
  }

  public async getTiltifyUsersMap() {
    const users = await this.getTiltifyUsers()
    return new Map(users?.map((u) => [u.slug, u]) ?? [])
  }

  // The Twitch channel linked to each site account, by the account's Tiltify slug (lower case).
  // The community page already shows these; the extension needs them for owners whose Tiltify
  // profile has no Twitch link (F-104). Stored with the socials (every 3 h) rather than read from
  // D1 on every 30 s display build (BG-2).
  public async getAccountTwitchChannels(): Promise<
    Map<string, AccountTwitchChannel>
  > {
    const stored =
      await this.storage.get<[string, AccountTwitchChannel][]>(
        ACCOUNT_TWITCH_KEY,
      )
    return new Map(stored ?? [])
  }

  // One channel per slug: the lowest Twitch id wins.
  private async loadAccountTwitchChannels() {
    const rows = await getDB(this.env)
      .select({
        tiltifySlug: accounts.tiltifySlug,
        id: twitchChannelSchema.id,
        login: twitchChannelSchema.login,
        displayName: twitchChannelSchema.displayName,
        profileImageUrl: twitchChannelSchema.profileImageUrl,
      })
      .from(accounts)
      .innerJoin(
        twitchChannelSchema,
        eq(twitchChannelSchema.userId, accounts.userId),
      )
      .where(eq(accounts.provider, 'tiltify'))
      .orderBy(twitchChannelSchema.id)
      .all()
    const out = new Map<string, AccountTwitchChannel>()
    for (const { tiltifySlug, ...channel } of rows) {
      const slug = tiltifySlug?.toLowerCase()
      const login = normalizeTwitchLogin(channel.login)
      if (!slug || !login || out.has(slug)) continue
      out.set(slug, { ...channel, login })
    }
    await this.storage.put(ACCOUNT_TWITCH_KEY, [...out])
  }

  // Twitch login of a campaign owner (normalized, '' if none): the hand-kept map first, then the
  // site account's linked channel (a Helix record), then the Tiltify profile's Twitch link, the
  // only free-text source, so the only one checked for shape (F-104).
  public campaignTwitchLogin(
    userSlug: string,
    user: TiltifyUserData | undefined,
    accountChannels: Map<string, AccountTwitchChannel>,
  ) {
    const known =
      tiltifySlugToTwitchLoginMap.get(userSlug) ??
      accountChannels.get(userSlug.toLowerCase())?.login
    return known
      ? normalizeTwitchLogin(known)
      : twitchLoginOrEmpty(user?.social?.twitch)
  }

  // Normalized Twitch logins of the current campaigns' owners (see campaignTwitchLogin)
  public async getAllTwitchLogins() {
    const [campaigns, users, accountChannels] = await Promise.all([
      this.getCampaigns(),
      this.getTiltifyUsersMap(),
      this.getAccountTwitchChannels(),
    ])
    const logins = new Set<string>()
    for (const c of campaigns) {
      const slug = c.user?.slug
      if (!slug) continue
      const login = this.campaignTwitchLogin(
        slug,
        users.get(slug),
        accountChannels,
      )
      if (login) logins.add(login)
    }
    return [...logins]
  }

  public async getAllYoutubeLogins() {
    const users = await this.getTiltifyUsers()
    return (users
      ?.map((c) => c.social.youtube)
      .filter((c) => c !== undefined)
      .filter((c) => c) ?? []) as string[]
  }

  public async updateTiltifyProfiles() {
    const db = getDB(this.env)
    const accountsList = await db
      .select({
        userId: accounts.userId,
        providerId: accounts.providerId,
        providerUsername: accounts.providerUsername,
        meta: accounts.meta,
      })
      .from(accounts)
      .where(eq(accounts.provider, 'tiltify'))
      .all()
    const api = new TiltifyAPI(this.env)
    const token = await api.getAppToken()
    if (!token) {
      console.error('updateTiltifyProfiles', 'no token')
      return
    }
    // Only changed columns of changed profiles: an unchanged profile writes nothing.
    const updates: BatchItem<'sqlite'>[] = []
    for (const account of accountsList) {
      const tiltifyUser = await api.getUserById(account.providerId, token)
      if (!tiltifyUser) continue
      const profile = tiltifyUser.data
      const set: Partial<typeof accounts.$inferInsert> = {}
      if (profile.username !== account.providerUsername)
        set.providerUsername = profile.username
      if (!sameJson(profile, account.meta)) set.meta = profile
      if (Object.keys(set).length === 0) continue
      updates.push(
        db
          .update(accounts)
          .set(set)
          .where(
            and(
              eq(accounts.userId, account.userId),
              eq(accounts.provider, 'tiltify'),
            ),
          ),
      )
      console.log('DO-scheduler', 'updated tiltify profile', profile.slug)
    }
    if (updates.length === 0) return
    try {
      const [first, ...rest] = updates
      await db.batch([first, ...rest])
    } catch (e) {
      console.error('updateTiltifyProfiles', 'error', loggableError(e)) // F-32
    }
  }

  // --- Storage key builders ---
  private campaignKey(userRef: string) {
    return `campaign:api:slug:${userRef}`
  }

  private campaignKeyUserSlug(userRef: string) {
    return `campaign:api:user-slug:${userRef}`
  }

  private campaignKeyId(userRef: string) {
    return `campaign:api:id:${userRef}`
  }

  private campaignGoalKey(userRef: string) {
    return `campaign-goal:api:slug:${userRef}`
  }

  private campaignGoalKeyUserSlug(userRef: string) {
    return `campaign-goal:api:user-slug:${userRef}`
  }

  private campaignGoalKeyId(userRef: string) {
    return `campaign-goal:api:id:${userRef}`
  }

  private campaignPreviousGoalKey(userRef: string) {
    return `campaign-previous-goal:api:slug:${userRef}`
  }

  private campaignPreviousGoalKeyUserSlug(userRef: string) {
    return `campaign-previous-goal:api:user-slug:${userRef}`
  }

  private campaignPreviousGoalKeyId(userRef: string) {
    return `campaign-previous-goal:api:id:${userRef}`
  }

  private causeKey(causeId: string) {
    return `cause:raw:${causeId}`
  }
}
