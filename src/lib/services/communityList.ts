import type {
  CommunityFundraiser,
  CommunityList,
  JJCampaignType,
  JJCauseType,
  UserWithInfo,
} from '../orpc/private/jjData/contract.ts'
import { normalizeTwitchLogin } from '../../do/utils/twitchLogins.ts'
import { tiltifyThumbnail } from '../utils/tiltifyImages.ts'
import { twitchThumbnail } from '../utils/twitchImages.ts'

// The community page lists the top N campaigns by raised, plus every account holder with a campaign.
export const COMMUNITY_TOP_N = 200

export interface CommunityListSources {
  /** All account holders (`getUsers`) */
  users: UserWithInfo[]
  /** All JJ campaigns of this year (`getCommunityCampaignsDisplayAll`) */
  campaigns: JJCampaignType[]
  /** Twitch logins currently live (`getLiveLogins`) */
  liveLogins: string[]
  causes: JJCauseType[]
  /** Profile images of the account holders' linked Twitch channels (`twitch_channels`) */
  twitchAvatars?: { userId: number; profileImageUrl: string | null }[]
}

const slugKey = (slug: string) => slug.trim().toLowerCase()

// The tiles show a 40px avatar: Twitch's 70x70 and a resized Tiltify upload instead of the originals
const tileAvatar = (url: string) => tiltifyThumbnail(twitchThumbnail(url))

// Tiltify's placeholder for users without an avatar
export const isDefaultAvatar = (url: string | null | undefined) =>
  !url || url.endsWith('/default-avatar.png')

// One campaign per Tiltify user; if a user has several, the highest raised wins.
function campaignsBySlug(campaigns: JJCampaignType[]) {
  const map = new Map<string, JJCampaignType>()
  for (const c of campaigns) {
    if (!c.tiltifySlug) continue
    const key = slugKey(c.tiltifySlug)
    const prev = map.get(key)
    if (!prev || c.raised.gbp > prev.raised.gbp) map.set(key, c)
  }
  return map
}

function compareFundraisers(a: CommunityFundraiser, b: CommunityFundraiser) {
  if (a.isLive !== b.isLive) return a.isLive ? -1 : 1
  if (a.hasActiveDonationMatch !== b.hasActiveDonationMatch) {
    return a.hasActiveDonationMatch ? -1 : 1
  }
  const ra = a.raised?.gbp ?? null
  const rb = b.raised?.gbp ?? null
  if (ra !== rb) {
    if (ra === null) return 1
    if (rb === null) return -1
    return rb - ra
  }
  const byName = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  if (byName !== 0) return byName
  return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
}

// Merges the top N campaigns with the account holders who have a campaign this year (overlap =
// same lowercased Tiltify slug) and sorts by live → dono match → raised (GBP desc) → name.
export function buildCommunityList(
  {
    users,
    campaigns,
    liveLogins,
    causes,
    twitchAvatars = [],
  }: CommunityListSources,
  topN = COMMUNITY_TOP_N,
): CommunityList {
  const live = new Set(liveLogins.map((l) => normalizeTwitchLogin(l)))
  const causeById = new Map(causes.map((c) => [c.id, c]))
  const twitchAvatarOf = new Map(
    twitchAvatars.flatMap((t) =>
      t.profileImageUrl ? [[t.userId, t.profileImageUrl] as const] : [],
    ),
  )

  // The view picks the Twitch image only for Twitch-primary accounts; replace Tiltify's placeholder
  // with the linked Twitch image, else the campaign's (Twitch-first in the DO).
  const memberAvatar = (u: UserWithInfo, c: JJCampaignType | undefined) => {
    if (!isDefaultAvatar(u.profileImage)) return u.profileImage
    const twitch = twitchAvatarOf.get(u.userId)
    if (twitch) return twitch
    if (c && !isDefaultAvatar(c.avatar)) return c.avatar
    return u.profileImage || c?.avatar || ''
  }
  const bySlug = campaignsBySlug(campaigns)

  const charityOf = (c: JJCampaignType) => {
    const cause = c.tiltifyCauseId ? causeById.get(c.tiltifyCauseId) : undefined
    return cause ? { id: cause.id, name: cause.name, logo: cause.logo } : null
  }

  const items = new Map<string, CommunityFundraiser>()

  for (const u of users) {
    const key = slugKey(u.tiltifySlug)
    if (!key || items.has(key)) continue
    const c = bySlug.get(key)
    if (!c) continue
    const login = normalizeTwitchLogin(u.twitchLogin || c.twitch)
    items.set(key, {
      key,
      name: u.username,
      avatar: tileAvatar(memberAvatar(u, c)),
      charity: charityOf(c),
      raised: c.raised,
      tiltifyUrl: c.tiltifyUrl,
      profileUrl: `/${key}`,
      twitchUrl: login ? `https://twitch.tv/${login}` : null,
      isLive: login ? live.has(login) : false,
      hasActiveDonationMatch: c.hasActiveDonationMatch,
      tags: u.tags.map(({ tagId, name, slug, color, usage }) => ({
        id: tagId,
        name,
        slug,
        color,
        usage,
      })),
    })
  }

  const top = [...bySlug.entries()]
    .sort(([, a], [, b]) => b.raised.gbp - a.raised.gbp)
    .slice(0, topN)
  for (const [key, c] of top) {
    if (items.has(key)) continue
    items.set(key, {
      key,
      name: c.tiltifyName,
      avatar: tileAvatar(c.avatar),
      charity: charityOf(c),
      raised: c.raised,
      tiltifyUrl: c.tiltifyUrl,
      profileUrl: null,
      twitchUrl: c.twitch ?? null,
      isLive: c.isTwitchLive,
      hasActiveDonationMatch: c.hasActiveDonationMatch,
      tags: c.tags,
    })
  }

  const list = [...items.values()].sort(compareFundraisers)
  return { count: list.length, topN, list }
}
