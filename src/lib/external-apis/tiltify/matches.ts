import { z } from 'zod/v4'
import {
  TiltifyDonationMatchWireSchema,
  tiltifyListEnvelopeSchema,
  type TiltifyDonationMatchWire,
} from '../../schema/donationReader.ts'
import { apiPath, MAX_PAGE_LIMIT, readJson, tiltifyRequest, type TiltifyQuota } from './http.ts'

/**
 * The active donation matches of a campaign or team campaign: `GET
 * /api/public/facts/{fact_id}/donation_matches?status=active`, first page only (100 is far more
 * than a campaign runs at once). A 404 is no matches. Malformed items are dropped.
 */
export async function listActiveFactMatches(
  token: string,
  factId: string,
): Promise<{ data: TiltifyDonationMatchWire[]; quota: TiltifyQuota }> {
  const path = apiPath('api', 'public', 'facts', factId, 'donation_matches')
  const { res, quota } = await tiltifyRequest(token, path, {
    query: { status: 'active', limit: MAX_PAGE_LIMIT },
    allow404: true,
  })
  if (res.status === 404) return { data: [], quota }
  const envelope = await readJson(res, tiltifyListEnvelopeSchema(z.unknown()), path)
  const data: TiltifyDonationMatchWire[] = []
  for (const item of envelope.data) {
    const parsed = TiltifyDonationMatchWireSchema.safeParse(item)
    if (parsed.success) data.push(parsed.data)
  }
  return { data, quota }
}
