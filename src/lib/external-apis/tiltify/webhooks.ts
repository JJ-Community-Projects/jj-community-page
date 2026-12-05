import {
  apiPath,
  discardBody,
  tiltifyRequest,
  type TiltifyQuota,
} from './http.ts'

// Private API, needs an app token with scope `public webhooks:write`
// (TiltifyAPI.getWebhookAppToken). The response bodies aren't needed and are discarded.

function subscriptionPath(endpointId: string, eventId: string) {
  return apiPath(
    'api',
    'private',
    'webhook_endpoints',
    endpointId,
    'webhook_subscriptions',
    eventId,
  )
}

/**
 * `PUT .../webhook_endpoints/{endpoint_id}/webhook_subscriptions/{event_id}`: subscribe the
 * endpoint to a campaign, team campaign or event. An upsert: one subscription per (endpoint,
 * event), the event types are replaced.
 */
export async function putSubscription(
  token: string,
  endpointId: string,
  eventId: string,
  eventTypes: string[],
): Promise<{ quota: TiltifyQuota }> {
  const { res, quota } = await tiltifyRequest(
    token,
    subscriptionPath(endpointId, eventId),
    { method: 'PUT', body: { event_types: eventTypes } },
  )
  await discardBody(res)
  return { quota }
}

/** `DELETE` of the same subscription. A 404 (already gone) counts as success. */
export async function deleteSubscription(
  token: string,
  endpointId: string,
  eventId: string,
): Promise<{ quota: TiltifyQuota }> {
  const { res, quota } = await tiltifyRequest(
    token,
    subscriptionPath(endpointId, eventId),
    { method: 'DELETE', allow404: true },
  )
  await discardBody(res)
  return { quota }
}

/** `POST .../webhook_endpoints/{endpoint_id}/activate`: re-enable an endpoint Tiltify deactivated. */
export async function activateEndpoint(
  token: string,
  endpointId: string,
): Promise<void> {
  const { res } = await tiltifyRequest(
    token,
    apiPath('api', 'private', 'webhook_endpoints', endpointId, 'activate'),
    { method: 'POST' },
  )
  await discardBody(res)
}
