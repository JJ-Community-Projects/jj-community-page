import {
  tiltifyDataEnvelopeSchema,
  TiltifyFactWireSchema,
  TiltifyIntegrationEventWireSchema,
  TiltifyTeamCampaignWireSchema,
  TiltifyTeamWireSchema,
  type TiltifyFactWire,
  type TiltifyIntegrationEventWire,
  type TiltifyTeamCampaignWire,
  type TiltifyTeamWire,
} from '../../schema/donationReader.ts'
import { apiPath, fetchAllPages, readJson, tiltifyRequest } from './http.ts'

const FactResponseSchema = tiltifyDataEnvelopeSchema(TiltifyFactWireSchema)

async function getFactAt(
  token: string,
  path: string,
): Promise<TiltifyFactWire | null> {
  const { res } = await tiltifyRequest(token, path, { allow404: true })
  if (res.status === 404) return null
  const body = await readJson(res, FactResponseSchema, path)
  return body.data
}

/** `GET /api/public/facts/{fact_id}`: any campaign, team campaign, event or cause. Null on 404. */
export function getFact(
  token: string,
  factId: string,
): Promise<TiltifyFactWire | null> {
  return getFactAt(token, apiPath('api', 'public', 'facts', factId))
}

/**
 * `GET /api/public/facts/by/slugs/{owner}/{slug}`, where owner is `@user` or `+team` (as in the
 * tiltify.com URL). Null on 404. The prefix stays literal (a valid path character); the rest is
 * encoded.
 */
export async function getFactBySlugs(
  token: string,
  owner: string,
  slug: string,
): Promise<TiltifyFactWire | null> {
  const prefix = owner.charAt(0)
  if ((prefix !== '@' && prefix !== '+') || owner.length < 2) {
    throw new TypeError("getFactBySlugs: owner must be '@user' or '+team'")
  }
  const base = apiPath('api', 'public', 'facts', 'by', 'slugs')
  const ownerSegment = prefix + encodeURIComponent(owner.slice(1))
  return getFactAt(token, `${base}/${ownerSegment}/${encodeURIComponent(slug)}`)
}

/**
 * `GET /api/public/users/{user_id}/integration_events`: the user's campaigns and team campaigns.
 * Follows the whole cursor chain (max 20 pages).
 */
export function listUserIntegrationEvents(
  token: string,
  userId: string,
): Promise<TiltifyIntegrationEventWire[]> {
  return fetchAllPages(
    token,
    apiPath('api', 'public', 'users', userId, 'integration_events'),
    TiltifyIntegrationEventWireSchema,
  )
}

/** `GET /api/public/users/{user_id}/teams`: the teams the user is in. Whole chain, max 20 pages. */
export function listUserTeams(
  token: string,
  userId: string,
): Promise<TiltifyTeamWire[]> {
  return fetchAllPages(
    token,
    apiPath('api', 'public', 'users', userId, 'teams'),
    TiltifyTeamWireSchema,
  )
}

/** `GET /api/public/teams/{team_id}/team_campaigns`. Whole chain, max 20 pages. */
export function listTeamCampaigns(
  token: string,
  teamId: string,
): Promise<TiltifyTeamCampaignWire[]> {
  return fetchAllPages(
    token,
    apiPath('api', 'public', 'teams', teamId, 'team_campaigns'),
    TiltifyTeamCampaignWireSchema,
  )
}
