// Tiltify webhook deliveries (`*:donation_updated`) for the donation reader. Configure the
// endpoint at Tiltify as `https://<host>/api/webhooks/tiltify` without a trailing slash
// (`trailingSlash: 'never'` answers a 301, which fails the delivery).
//
// Order: raw bytes, signature, then parse. Once the signature is verified every outcome is a 204:
// a non-2xx makes Tiltify retry, and after about an hour of failures it deactivates the endpoint
// for every subscription. Replays are deduped on `meta.id` in the campaign object, so there is no
// timestamp window (Tiltify's retries keep the original timestamp).
//
// Astro's `checkOrigin` (astro.config.mjs) doesn't block this POST: it only checks form content
// types (`application/x-www-form-urlencoded`, `multipart/form-data`, `text/plain`), and even then
// lets a request without `Sec-Fetch-Site` and `Origin` through. Tiltify sends `application/json`
// and no Origin. The workers tests stub Astro, so this is documented here, not tested there.
//
// Never log donor names, comments, signatures or the secret: event ids, campaign ids and reasons only.
export const prerender = false

import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { donationReaderCampaignStub } from '../../../../do/donationReader/channels.ts'
import { loggableError } from '../../../../lib/db/loggableError.ts'
import { verifyTiltifySignature } from '../../../../lib/external-apis/tiltify/webhookSignature.ts'
import {
  TiltifyWebhookEnvelopeSchema,
  type TiltifyWebhookEnvelope,
} from '../../../../lib/schema/donationReader.ts'

const SIGNATURE_HEADER = 'x-tiltify-signature'
const TIMESTAMP_HEADER = 'x-tiltify-timestamp'
const ENDPOINT_HEADER = 'x-tiltify-endpoint'

/**
 * A donation delivery is a few KB (one donation, its facts and matches); 64 KB leaves a wide
 * margin, so a real delivery never gets the pre-verification 413 (which Tiltify would retry).
 */
const MAX_BODY_BYTES = 64 * 1024
/** Routing fallback: campaign objects tried at most per delivery. */
const MAX_CANDIDATES = 4
/** `SimpleFact.usage_type` values of a team campaign. */
const TEAM_USAGE_TYPES = new Set(['team_campaign', 'team_event'])

const LOG = '[donation-reader webhook]'

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })
const accepted = () => new Response(null, { status: 204 })

let warnedMisconfigured = false

export const POST: APIRoute = async ({ request }) => {
  // Read per request, never at module load (tests unset it).
  const secret = env.TILTIFY_WEBHOOK_SECRET?.trim()
  if (!secret) {
    if (!warnedMisconfigured) {
      warnedMisconfigured = true
      console.error(LOG, 'TILTIFY_WEBHOOK_SECRET is not set')
    }
    return text('misconfigured', 500)
  }

  const signature = request.headers.get(SIGNATURE_HEADER)
  const timestamp = request.headers.get(TIMESTAMP_HEADER)
  if (!signature || !timestamp) return text('missing signature', 401)

  if (declaredTooLarge(request)) return text('payload too large', 413)
  const rawBody = await readBodyCapped(request, MAX_BODY_BYTES)
  if (!rawBody) return text('payload too large', 413)

  if (!(await verifyTiltifySignature(secret, timestamp, rawBody, signature)))
    return text('invalid signature', 401)

  // Verified: from here on always 204, whatever happens.
  try {
    await handleVerified(request, rawBody)
  } catch (error) {
    console.error(LOG, 'unexpected failure', loggableError(error))
  }
  return accepted()
}

/** `Content-Length` over the limit (when the request declares one). */
function declaredTooLarge(request: Request): boolean {
  const declared = request.headers.get('content-length')
  if (declared === null) return false
  const length = Number(declared)
  return Number.isFinite(length) && length > MAX_BODY_BYTES
}

/**
 * The raw body, or null once it passes `max` bytes. Read as a stream and cancelled at the cap, so
 * an unsigned request without `Content-Length` can't make the isolate buffer a huge body before
 * the signature check.
 */
async function readBodyCapped(request: Request, max: number): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

async function handleVerified(request: Request, rawBody: Uint8Array): Promise<void> {
  const envelope = parseEnvelope(rawBody)
  if (!envelope) return
  const { meta } = envelope
  warnOnEndpointMismatch(request, meta.id)
  if (!meta.event_type.endsWith(':donation_updated')) return
  await deliver(envelope)
}

/** The validated envelope, or null (logged with a fixed reason: parser messages quote the input). */
function parseEnvelope(rawBody: Uint8Array): TiltifyWebhookEnvelope | null {
  let json: unknown
  try {
    json = JSON.parse(new TextDecoder().decode(rawBody))
  } catch {
    console.warn(LOG, 'ignored: body is not JSON')
    return null
  }
  const parsed = TiltifyWebhookEnvelopeSchema.safeParse(json)
  if (!parsed.success) {
    console.warn(LOG, 'ignored: not a donation envelope', metaIdOf(json))
    return null
  }
  return parsed.data
}

/** `meta.id` of an unvalidated body, when it is a short string (for logs only). */
function metaIdOf(json: unknown): string | null {
  const id = (json as { meta?: { id?: unknown } } | null)?.meta?.id
  return typeof id === 'string' && id.length <= 64 ? id : null
}

/** The signature proved the delivery is ours; a different endpoint id is only worth a warning. */
function warnOnEndpointMismatch(request: Request, eventId: string): void {
  const expected = env.TILTIFY_WEBHOOK_ENDPOINT_ID?.trim()
  const received = request.headers.get(ENDPOINT_HEADER)
  // The header isn't signed: log only a short, id-shaped copy of it
  if (expected && received !== expected)
    console.warn(LOG, 'endpoint id mismatch', {
      eventId,
      received: received?.replace(/[^A-Za-z0-9-]/g, '').slice(0, 40) ?? null,
    })
}

/**
 * The campaign objects to try, in order. `meta.subscription_source_id` is the campaign the
 * subscription was made on, so it alone decides. Without it (unverified team behaviour): the team
 * campaign, team-like facts, then the donation's own campaign.
 */
function routingCandidates(envelope: TiltifyWebhookEnvelope): string[] {
  const source = envelope.meta.subscription_source_id
  if (source) return [source]
  const { data } = envelope
  const ids = [
    data.team_event_id,
    ...(data.facts ?? [])
      .filter((fact) => fact.usage_type && TEAM_USAGE_TYPES.has(fact.usage_type))
      .map((fact) => fact.id),
    data.campaign_id,
  ]
  const unique = [...new Set(ids.filter((id): id is string => typeof id === 'string' && id !== ''))]
  return unique.slice(0, MAX_CANDIDATES)
}

/** Hands the delivery to the first campaign object that has been opened. */
async function deliver(envelope: TiltifyWebhookEnvelope): Promise<void> {
  const eventId = envelope.meta.id
  for (const campaignId of routingCandidates(envelope)) {
    try {
      const result = await donationReaderCampaignStub(env, campaignId).ingestWebhook(envelope)
      if (result.reason === 'not-open') continue
      if (result.reason === 'invalid')
        console.warn(LOG, 'rejected by campaign object', { eventId, campaignId, reason: result.reason })
      return
    } catch (error) {
      // Lost here, picked up by the object's REST reconcile.
      console.error(LOG, 'ingest failed', { eventId, campaignId }, loggableError(error))
      return
    }
  }
}
