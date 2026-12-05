import type { JJCampaign } from '../../do/types/JJAPIModel.ts'
import { factKind } from '../../do/donationReader/DonationReaderCampaign.ts'
import { getFact, getFactBySlugs } from '../external-apis/tiltify/index.ts'
import type { DonationReaderCampaignItem } from '../schema/donationReader.ts'
import { TiltifyAPI } from '../TiltifyAPI.ts'

// Donation reader campaigns: which ones belong to Jingle Jam (from the JingleJamData object's
// stored campaigns), the admin campaign picker, and resolving a pasted Tiltify link. Used by the
// donation reader oRPC procedures; takes `env`, so pages can use it too.

export type CampaignKind = 'campaign' | 'team'

/** One Jingle Jam campaign in the admin picker. */
export type DonationReaderCampaignOption = {
  id: string
  name: string
  /** The team's name for a team campaign, else the creator's. */
  ownerName: string | null
  url: string | null
  kind: CampaignKind
}

/** A campaign a Tiltify link, id or Jingle Jam streamer slug points at. */
export type ResolvedTiltifyCampaign = {
  id: string
  name: string
  kind: CampaignKind
  /** unpublished, published, retired; null when unknown (a stored Jingle Jam campaign) */
  status: string | null
  url: string | null
}

function jingleJamStub(env: Env) {
  return env.JingleJamData.get(env.JingleJamData.idFromName('JJ_API_CACHE'))
}

/** One stored Jingle Jam campaign by its Tiltify id (one storage read, not the whole list). */
async function jingleJamCampaign(
  env: Env,
  campaignId: string,
): Promise<JJCampaign | undefined> {
  const campaign = await jingleJamStub(env).getCampaign(campaignId)
  // getCampaign also matches a creator slug; only an id match counts here
  return campaign?.id === campaignId ? campaign : undefined
}

/** The tracker's `type`: 'team_event' is a team campaign, 'campaign' a personal one. */
function jjKind(campaign: JJCampaign): CampaignKind | undefined {
  if (campaign.type === 'team_event') return 'team'
  if (campaign.type === 'campaign') return 'campaign'
  return undefined
}

/**
 * Marks the Jingle Jam campaigns of a user's list (`jingleJam: true`). A campaign is Jingle Jam
 * when:
 * 1. its id is one of the JingleJamData object's stored campaigns, or
 * 2. it is a member campaign of such a team campaign (`teamCampaignId`), or
 * 3. it belongs to the same Tiltify fundraising event as a campaign matched by 1 or 2 (covers a
 *    campaign created after the tracker's last refresh).
 * Cause ids are not used: a charity's cause also has campaigns outside Jingle Jam. The stored
 * campaigns are the current year's (beta serves 2025 on purpose, so 2026 campaigns stay unmarked
 * there).
 */
export async function markJingleJamCampaigns(
  env: Env,
  campaigns: DonationReaderCampaignItem[],
): Promise<DonationReaderCampaignItem[]> {
  const ids = new Set<string>()
  for (const c of campaigns) {
    ids.add(c.id)
    if (c.teamCampaignId) ids.add(c.teamCampaignId)
  }
  const found = await Promise.all(
    [...ids].map(async (id) => ((await jingleJamCampaign(env, id)) ? id : null)),
  )
  const jjIds = new Set(found.filter((id): id is string => id !== null))

  const direct = (c: DonationReaderCampaignItem) =>
    jjIds.has(c.id) || (c.teamCampaignId !== null && jjIds.has(c.teamCampaignId))
  const eventIds = new Set(
    campaigns
      .filter(direct)
      .map((c) => c.fundraisingEventId)
      .filter((id): id is string => !!id),
  )
  return campaigns.map((c) => ({
    ...c,
    jingleJam:
      direct(c) || (c.fundraisingEventId !== null && eventIds.has(c.fundraisingEventId)),
  }))
}

/** The kind of a stored Jingle Jam campaign, or undefined when unknown (not stored, no type). */
export async function jingleJamCampaignKind(
  env: Env,
  campaignId: string,
): Promise<CampaignKind | undefined> {
  const campaign = await jingleJamCampaign(env, campaignId)
  return campaign ? jjKind(campaign) : undefined
}

/** Every stored Jingle Jam campaign for the admin picker, by name (then id). */
export async function jingleJamCampaignOptions(
  env: Env,
): Promise<DonationReaderCampaignOption[]> {
  const campaigns = await jingleJamStub(env).getCampaigns()
  return campaigns
    .map((c) => ({
      id: c.id,
      name: c.name,
      ownerName: c.team?.name || c.user?.name || null,
      url: c.url || null,
      kind: jjKind(c) ?? 'campaign',
    }))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
}

// ---------------------------------------------------------------------------------------------
// Tiltify links

export type TiltifyCampaignRef =
  | { type: 'id'; id: string }
  | { type: 'slug'; owner: string; slug: string }
  /** The Jingle Jam campaign of the Tiltify user with this slug (the JingleJamData object's). */
  | { type: 'jjUser'; slug: string }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Shaped like a campaign id but not one: a mistyped id, never read as a user slug
const BROKEN_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]*$/i
const SLUG = /^[A-Za-z0-9_.-]+$/
const TILTIFY_HOSTS = new Set(['tiltify.com', 'www.tiltify.com'])

/** Decoded `@user`/`+team` and campaign slug path segments as a ref; null for anything else. */
function slugRef(segments: string[]): TiltifyCampaignRef | null {
  if (segments.length !== 2) return null
  const [owner, slug] = segments
  const prefix = owner.charAt(0)
  if (prefix !== '@' && prefix !== '+') return null
  if (!SLUG.test(owner.slice(1)) || !SLUG.test(slug)) return null
  return { type: 'slug', owner, slug }
}

/**
 * What an admin pastes into the picker or puts into `?campaign=`, one of:
 * - a campaign link: `https://tiltify.com/@user/slug` or `https://tiltify.com/+team/slug`, with
 *   or without `www.` and a trailing slash; query and fragment ignored;
 * - the path of such a link: `@user/slug` or `+team/slug`, URL-encoded or not, trailing slash
 *   allowed;
 * - a campaign id (UUID);
 * - a bare Tiltify user slug: that streamer's Jingle Jam campaign (a campaign slug alone isn't
 *   unique on Tiltify).
 * Null for anything else: http:, other hosts, sub-pages, a mistyped id, junk.
 */
export function parseTiltifyCampaignRef(input: string): TiltifyCampaignRef | null {
  const text = input.trim()
  if (UUID.test(text)) return { type: 'id', id: text.toLowerCase() }

  // The path of a link, as typed or URL-encoded as a whole (`%40user%2Fslug`)
  if (/^(?:[@+]|%40|%2b)/i.test(text)) {
    let path: string
    try {
      path = decodeURIComponent(text)
    } catch {
      return null
    }
    return slugRef(path.replace(/\/$/, '').split('/'))
  }

  if (SLUG.test(text)) {
    return BROKEN_UUID.test(text) ? null : { type: 'jjUser', slug: text }
  }

  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !TILTIFY_HOSTS.has(url.hostname.toLowerCase())) return null
  if (url.username || url.password || url.port) return null

  const segments = url.pathname.replace(/\/$/, '').split('/').slice(1)
  try {
    return slugRef(segments.map((segment) => decodeURIComponent(segment)))
  } catch {
    return null
  }
}

/** Thrown when Tiltify can't be asked (no app token). Tiltify HTTP errors propagate as they are. */
export class TiltifyUnavailableError extends Error {
  constructor() {
    super('Tiltify app token unavailable')
    this.name = 'TiltifyUnavailableError'
  }
}

/**
 * The stored Jingle Jam campaign of the Tiltify user with this slug (as given, else lowercased).
 * Never asks Tiltify: a streamer without a stored Jingle Jam campaign is not found.
 */
async function jingleJamCampaignOfUser(
  env: Env,
  slug: string,
): Promise<ResolvedTiltifyCampaign | null> {
  const stub = jingleJamStub(env)
  const lower = slug.toLowerCase()
  const campaign =
    (await stub.getCampaignByUserSlug(slug)) ??
    (lower !== slug ? await stub.getCampaignByUserSlug(lower) : undefined)
  if (!campaign) return null
  return {
    id: campaign.id,
    name: campaign.name,
    kind: jjKind(campaign) ?? 'campaign',
    // the tracker doesn't store the campaign's Tiltify status
    status: null,
    url: campaign.url || null,
  }
}

/**
 * The campaign a ref points at: a streamer slug from the stored Jingle Jam campaigns (no Tiltify
 * request), everything else from Tiltify with the app token. Null when it isn't found.
 */
export async function resolveTiltifyCampaign(
  env: Env,
  ref: TiltifyCampaignRef,
): Promise<ResolvedTiltifyCampaign | null> {
  if (ref.type === 'jjUser') return jingleJamCampaignOfUser(env, ref.slug)
  const token = await new TiltifyAPI(env).getAppToken()
  if (!token) throw new TiltifyUnavailableError()
  const fact =
    ref.type === 'id'
      ? await getFact(token, ref.id)
      : await getFactBySlugs(token, ref.owner, ref.slug)
  if (!fact) return null
  return {
    id: fact.id,
    name: fact.name,
    kind: factKind(fact),
    status: fact.status,
    url:
      fact.url ??
      fact.fact_url ??
      (ref.type === 'slug' ? `https://tiltify.com/${ref.owner}/${ref.slug}` : null),
  }
}
