import { z } from 'zod/v4'

// Tiltify v5 wire shapes (snake_case raw JSON). Hand-written: the generated camelCase models in
// src/lib/externalAPI/tiltify/api/ don't match the raw JSON (F-107), so never cast to them.
// Lenient: enum-like fields are plain strings, unknown keys stripped. One invalid item fails its whole
// list page, so keep required fields minimal.

const nullish = <T extends z.ZodType>(schema: T) => schema.nullable().optional()

export const TiltifyMoneyWireSchema = z.object({
  currency: z.string(),
  value: z.string(),
})
export type TiltifyMoneyWire = z.infer<typeof TiltifyMoneyWireSchema>

export const TiltifyImageWireSchema = z.object({
  src: nullish(z.string()),
  alt: nullish(z.string()),
  width: nullish(z.number()),
  height: nullish(z.number()),
})
export type TiltifyImageWire = z.infer<typeof TiltifyImageWireSchema>

/** `SimpleFact`: one link of the chain a donation or fact belongs to (campaign, team, event, cause). */
export const TiltifySimpleFactWireSchema = z.object({
  id: z.string(),
  name: nullish(z.string()),
  /** campaign, personal_campaign, team_campaign, team_event, fundraising_event_activation, cause, auction_house */
  usage_type: nullish(z.string()),
})
export type TiltifySimpleFactWire = z.infer<typeof TiltifySimpleFactWireSchema>

export const TiltifyDonationMatchWireSchema = z.object({
  id: nullish(z.string()),
  active: nullish(z.boolean()),
  amount: nullish(TiltifyMoneyWireSchema),
  pledged_amount: nullish(TiltifyMoneyWireSchema),
  started_at_amount: nullish(TiltifyMoneyWireSchema),
  total_amount_raised: nullish(TiltifyMoneyWireSchema),
  /** The spec says 'all' | 'amount'; live payloads also send e.g. 'paid_all'. */
  match_type: nullish(z.string()),
  matched_by: nullish(z.string()),
  donation_id: nullish(z.string()),
  starts_at: nullish(z.string()),
  ends_at: nullish(z.string()),
  inserted_at: nullish(z.string()),
  updated_at: nullish(z.string()),
  completed_at: nullish(z.string()),
})
export type TiltifyDonationMatchWire = z.infer<typeof TiltifyDonationMatchWireSchema>

export const TiltifyRewardClaimWireSchema = z.object({
  id: nullish(z.string()),
  reward_id: nullish(z.string()),
  quantity: nullish(z.number()),
})
export type TiltifyRewardClaimWire = z.infer<typeof TiltifyRewardClaimWireSchema>

/** A donation, as listed by `facts/{id}/donations` and sent as webhook `data`. */
export const TiltifyDonationWireSchema = z.object({
  id: z.string(),
  legacy_id: nullish(z.number()),
  amount: TiltifyMoneyWireSchema,
  completed_at: nullish(z.string()),
  /** Only on webhook payloads (checkout start, ~20-30 s before completed_at). */
  created_at: nullish(z.string()),
  /** May be "Anonymous" for anonymous or moderated donations. Never log it. */
  donor_name: z.string(),
  /** Never log it. */
  donor_comment: nullish(z.string()),
  campaign_id: nullish(z.string()),
  team_event_id: nullish(z.string()),
  cause_id: nullish(z.string()),
  fundraising_event_id: nullish(z.string()),
  /** Deprecated by Tiltify in favour of reward_claims. */
  reward_id: nullish(z.string()),
  reward_claims: nullish(z.array(TiltifyRewardClaimWireSchema)),
  poll_id: nullish(z.string()),
  poll_option_id: nullish(z.string()),
  target_id: nullish(z.string()),
  sustained: nullish(z.boolean()),
  donation_matches: nullish(z.array(TiltifyDonationMatchWireSchema)),
  facts: nullish(z.array(TiltifySimpleFactWireSchema)),
  /** Null on public webhook events. */
  payment_status: nullish(z.string()),
  is_match: nullish(z.boolean()),
})
export type TiltifyDonationWire = z.infer<typeof TiltifyDonationWireSchema>

export const TiltifyUserWireSchema = z.object({
  id: z.string(),
  username: nullish(z.string()),
  slug: nullish(z.string()),
  url: nullish(z.string()),
  avatar: nullish(TiltifyImageWireSchema),
})
export type TiltifyUserWire = z.infer<typeof TiltifyUserWireSchema>

/** `Team`, as listed by `users/{id}/teams` and nested in facts and team campaigns. */
export const TiltifyTeamWireSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: nullish(z.string()),
  url: nullish(z.string()),
  legacy_id: nullish(z.number()),
  avatar: nullish(TiltifyImageWireSchema),
  total_amount_raised: nullish(TiltifyMoneyWireSchema),
})
export type TiltifyTeamWire = z.infer<typeof TiltifyTeamWireSchema>

/** `Fact` (any campaign, team campaign, event or cause), from `facts/{id}` and `facts/by/slugs`. */
export const TiltifyFactWireSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** unpublished, published, retired */
  status: z.string(),
  slug: nullish(z.string()),
  /** Not in the spec's Fact (only on SimpleFact); kept in case Tiltify adds it. */
  usage_type: nullish(z.string()),
  /** The spec's Fact has `fact_url`, not `url`. */
  fact_url: nullish(z.string()),
  url: nullish(z.string()),
  donate_url: nullish(z.string()),
  /** Raised directly on this fact. */
  amount_raised: nullish(TiltifyMoneyWireSchema),
  /** Including supporting facts (team members). */
  total_amount_raised: nullish(TiltifyMoneyWireSchema),
  goal: nullish(TiltifyMoneyWireSchema),
  supporting_type: nullish(z.string()),
  published_at: nullish(z.string()),
  retired_at: nullish(z.string()),
  starts_at: nullish(z.string()),
  ends_at: nullish(z.string()),
  avatar: nullish(TiltifyImageWireSchema),
  team: nullish(TiltifyTeamWireSchema),
  user: nullish(TiltifyUserWireSchema),
  parent_facts: nullish(z.array(TiltifySimpleFactWireSchema)),
})
export type TiltifyFactWire = z.infer<typeof TiltifyFactWireSchema>

/**
 * `users/{id}/integration_events` item: spec `oneOf Campaign | TeamCampaign`, so a superset. Campaigns
 * have `team_campaign_id`, `user_id`, `user`, `supporting_type`; team campaigns `team_id`, `team`,
 * `supportable`, `currency_code`.
 */
export const TiltifyIntegrationEventWireSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** unpublished, published, retired */
  status: z.string(),
  slug: nullish(z.string()),
  url: nullish(z.string()),
  donate_url: nullish(z.string()),
  legacy_id: nullish(z.number()),
  team_campaign_id: nullish(z.string()),
  fundraising_event_id: nullish(z.string()),
  cause_id: nullish(z.string()),
  amount_raised: nullish(TiltifyMoneyWireSchema),
  total_amount_raised: nullish(TiltifyMoneyWireSchema),
  supporting_amount_raised: nullish(TiltifyMoneyWireSchema),
  goal: nullish(TiltifyMoneyWireSchema),
  currency_code: nullish(z.string()),
  supporting_type: nullish(z.string()),
  supportable: nullish(z.string()),
  published_at: nullish(z.string()),
  retired_at: nullish(z.string()),
  avatar: nullish(TiltifyImageWireSchema),
  user_id: nullish(z.string()),
  user: nullish(TiltifyUserWireSchema),
  team_id: nullish(z.string()),
  team: nullish(TiltifyTeamWireSchema),
  parent_facts: nullish(z.array(TiltifySimpleFactWireSchema)),
})
export type TiltifyIntegrationEventWire = z.infer<typeof TiltifyIntegrationEventWireSchema>

/** `TeamCampaign`, as listed by `teams/{id}/team_campaigns`. */
export const TiltifyTeamCampaignWireSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** unpublished, published, retired */
  status: z.string(),
  slug: nullish(z.string()),
  url: nullish(z.string()),
  donate_url: nullish(z.string()),
  legacy_id: nullish(z.number()),
  team_id: nullish(z.string()),
  team: nullish(TiltifyTeamWireSchema),
  amount_raised: nullish(TiltifyMoneyWireSchema),
  total_amount_raised: nullish(TiltifyMoneyWireSchema),
  supporting_amount_raised: nullish(TiltifyMoneyWireSchema),
  goal: nullish(TiltifyMoneyWireSchema),
  currency_code: nullish(z.string()),
  supportable: nullish(z.string()),
  published_at: nullish(z.string()),
  retired_at: nullish(z.string()),
  avatar: nullish(TiltifyImageWireSchema),
  parent_facts: nullish(z.array(TiltifySimpleFactWireSchema)),
})
export type TiltifyTeamCampaignWire = z.infer<typeof TiltifyTeamCampaignWireSchema>

export const TiltifyListMetadataWireSchema = z.object({
  /** Cursor of the next page, null on the last one. */
  after: nullish(z.string()),
  before: nullish(z.string()),
  limit: nullish(z.number()),
})
export type TiltifyListMetadataWire = z.infer<typeof TiltifyListMetadataWireSchema>

export const tiltifyListEnvelopeSchema = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    metadata: nullish(TiltifyListMetadataWireSchema),
  })
export type TiltifyListEnvelope<T> = {
  data: T[]
  metadata?: TiltifyListMetadataWire | null
}

export const tiltifyDataEnvelopeSchema = <T extends z.ZodType>(item: T) =>
  z.object({ data: item })

export const TiltifyWebhookMetaWireSchema = z.object({
  /** Unique per delivery event; the idempotency key. */
  id: z.string(),
  /** e.g. public:direct:donation_updated, public:indirect:donation_updated */
  event_type: z.string(),
  generated_at: z.string(),
  attempted_at: z.string(),
  /** The fact (campaign, team campaign, event) the subscription was made on. */
  subscription_source_id: nullish(z.string()),
  subscription_source_type: nullish(z.string()),
  /** Only on relay events. */
  relay_id: nullish(z.string()),
})
export type TiltifyWebhookMetaWire = z.infer<typeof TiltifyWebhookMetaWireSchema>

/** Body of a `*:donation_updated` webhook delivery. */
export const TiltifyWebhookEnvelopeSchema = z.object({
  data: TiltifyDonationWireSchema,
  meta: TiltifyWebhookMetaWireSchema,
})
export type TiltifyWebhookEnvelope = z.infer<typeof TiltifyWebhookEnvelopeSchema>

// Donation reader shapes served by the campaign DO (our own camelCase, built from the wire types).

/** A Tiltify campaign id as the reader takes it (contract inputs, the focused view's URL). */
export const CampaignIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9-]+$/)

export const DonationSortSchema = z.enum(['newest', 'oldest', 'amountDesc', 'amountAsc'])
export type DonationSort = z.infer<typeof DonationSortSchema>

export const DonationFilterSchema = z.object({
  /** Minor units of the campaign currency (compares the converted amount). */
  amountMin: z.number().int().nonnegative().optional(),
  amountMax: z.number().int().nonnegative().optional(),
  /** completed_at range, inclusive. */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  hasComment: z.boolean().optional(),
  /** Text search in donor name and comment (case-insensitive substring). */
  q: z.string().max(100).optional(),
  hasReward: z.boolean().optional(),
  hasPoll: z.boolean().optional(),
  hasTarget: z.boolean().optional(),
  hasMatch: z.boolean().optional(),
  /** Team campaigns: only donations made on this member campaign. */
  memberCampaignId: z.string().min(1).max(64).optional(),
  unreadOnly: z.boolean().optional(),
})
export type DonationFilter = z.infer<typeof DonationFilterSchema>

export const DonationListQuerySchema = z.object({
  sort: DonationSortSchema.default('newest'),
  filter: DonationFilterSchema.default({}),
  /** Opaque, from the previous page's `nextCursor`. */
  cursor: z.string().max(512).optional(),
  /** Numbered pages: rows to skip in the sorted list. When set, `cursor` is ignored. */
  offset: z.number().int().min(0).max(100_000).optional(),
  limit: z.number().int().min(1).max(100).default(50),
})
/** What a caller sends (`sort`, `filter` and `limit` may be left out). */
export type DonationListQuery = z.input<typeof DonationListQuerySchema>

export const DonationRowSchema = z.object({
  id: z.string(),
  /** The campaign the donation was made on (a member campaign for team campaigns). */
  campaignId: z.string().nullable(),
  /** Team campaigns: the member campaign's name; null on personal campaigns. */
  memberCampaignName: z.string().nullable(),
  amountMinor: z.number().int(),
  currency: z.string(),
  /** The amount converted to the campaign currency (sorting and amount filters use it). */
  amountCmpMinor: z.number().int(),
  donorName: z.string(),
  donorComment: z.string().nullable(),
  /** ISO 8601 in UTC with six fraction digits, so it sorts as text. */
  completedAt: z.string(),
  rewardIds: z.array(z.string()),
  pollId: z.string().nullable(),
  pollOptionId: z.string().nullable(),
  targetId: z.string().nullable(),
  hasMatch: z.boolean(),
  sustained: z.boolean(),
  /** Shared read mark: who marked it (user id) and when (epoch ms). */
  readBy: z.number().int().nullable(),
  readAt: z.number().int().nullable(),
  /** When we first stored it (epoch ms). */
  firstSeenAt: z.number().int(),
})
export type DonationRow = z.infer<typeof DonationRowSchema>

export const DonationListPageSchema = z.object({
  items: z.array(DonationRowSchema),
  nextCursor: z.string().nullable(),
  /** Rows matching the filter, on every page (cursor or offset). */
  total: z.number().int().nonnegative(),
  /** The request's cursor was malformed or made for another sort (the page is empty). */
  invalidCursor: z.literal(true).optional(),
})
export type DonationListPage = z.infer<typeof DonationListPageSchema>

export const DonationReaderStatusSchema = z.object({
  state: z.enum(['live', 'backfilling', 'retrying', 'rest-only', 'idle']),
  /** `retrying`: 'quota', 'rate-limited', 'tiltify-error'; else 'fx-unavailable', 'no-endpoint', 'capped' */
  detail: z.string().nullable(),
  stored: z.number().int().nonnegative(),
  backfillDone: z.boolean(),
  subscribed: z.boolean(),
  campaign: z
    .object({
      id: z.string(),
      name: z.string().nullable(),
      kind: z.enum(['campaign', 'team']),
      currency: z.string().nullable(),
      status: z.string().nullable(),
    })
    .nullable(),
})
export type DonationReaderStatus = z.infer<typeof DonationReaderStatusSchema>

/** An active donation match of the campaign (the overview). */
export const DonationReaderMatchSchema = z.object({
  id: z.string(),
  /** Who started it (Tiltify's `matched_by`). Never log it. */
  matchedBy: z.string(),
  currency: z.string(),
  /** The most it matches. */
  pledgedMinor: z.number().int().nonnegative(),
  /** Matched so far: raised while it runs, up to the pledge. */
  matchedMinor: z.number().int().nonnegative(),
  /** When it started (normalized timestamp). */
  startedAt: z.string().nullable(),
  /** When it ends (normalized timestamp). */
  endsAt: z.string().nullable(),
})
export type DonationReaderMatch = z.infer<typeof DonationReaderMatchSchema>

/** The overview above the reader's list: over every stored donation (no filter). */
export const DonationReaderOverviewSchema = z.object({
  total: z.number().int().nonnegative(),
  /** Completed in the last 12 hours. */
  last12h: z.number().int().nonnegative(),
  read: z.number().int().nonnegative(),
  unread: z.number().int().nonnegative(),
  /** The currency the sums are in (the campaign's); null until the campaign is loaded. */
  currency: z.string().nullable(),
  /**
   * What Tiltify counts as raised, in the campaign currency: the stored donations (converted) plus
   * `matchedMinor`.
   */
  raisedMinor: z.number().int(),
  /** Matched money in `raisedMinor` that isn't a stored donation yet (running matches, mostly). */
  matchedMinor: z.number().int().nonnegative(),
  /** The stored donations completed in the last 12 hours (matched money not included). */
  raised12hMinor: z.number().int(),
  /** The history stopped at the backfill cap: `raisedMinor` is a lower bound. */
  raisedPartial: z.boolean(),
  /** Some amounts were converted without an exchange rate (rate 1). */
  raisedEstimated: z.boolean(),
  /** Active donation matches, ending soonest first. */
  matches: z.array(DonationReaderMatchSchema),
})
export type DonationReaderOverview = z.infer<typeof DonationReaderOverviewSchema>

export const DonationReaderEventSchema = z.discriminatedUnion('event', [
  z.object({
    event: z.literal('donation'),
    donation: DonationRowSchema,
    /** False for an edit of a stored donation (e.g. moderation renamed the donor). */
    isNew: z.boolean(),
  }),
  z.object({
    event: z.literal('read'),
    donationIds: z.array(z.string()),
    read: z.boolean(),
    by: z.number().int(),
    at: z.number().int(),
  }),
  z.object({
    event: z.literal('readAll'),
    /** completed_at bound, inclusive. */
    upTo: z.string(),
    by: z.number().int(),
    at: z.number().int(),
  }),
  z.object({ event: z.literal('status'), status: DonationReaderStatusSchema }),
])
export type DonationReaderEvent = z.infer<typeof DonationReaderEventSchema>

// Served by the user DO (campaign picker + saved view).

/** One campaign in a user's campaign picker (own campaigns and their teams' campaigns). */
export const DonationReaderCampaignItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['campaign', 'team']),
  /** unpublished, published, retired */
  status: z.string().nullable(),
  /** status === 'published' and not retired. */
  active: z.boolean(),
  url: z.string().nullable(),
  publishedAt: z.string().nullable(),
  retiredAt: z.string().nullable(),
  causeId: z.string().nullable(),
  fundraisingEventId: z.string().nullable(),
  /** A member campaign: the team campaign it supports. */
  teamCampaignId: z.string().nullable(),
  teamName: z.string().nullable(),
  /** Team campaigns: the total including member campaigns. */
  amountRaised: z.object({ currency: z.string(), value: z.string() }).nullable(),
  /** A Jingle Jam campaign. Set by the oRPC layer; always false from the user object. */
  jingleJam: z.boolean(),
})
export type DonationReaderCampaignItem = z.infer<typeof DonationReaderCampaignItemSchema>

export const DonationReaderCampaignListSchema = z.object({
  campaigns: z.array(DonationReaderCampaignItemSchema),
  /** When the list was fetched from Tiltify (epoch ms). */
  fetchedAt: z.number(),
  /** Tiltify failed, so this is an older cached list. */
  stale: z.boolean(),
})
export type DonationReaderCampaignList = z.infer<typeof DonationReaderCampaignListSchema>

/** Rows per page of the reader's list. */
export const DonationPageSizeSchema = z.union([z.literal(10), z.literal(20), z.literal(50)])
export type DonationPageSize = z.infer<typeof DonationPageSizeSchema>

export const DonationReaderPrefsSchema = z.object({
  lastCampaignId: z.string().min(1).max(64).nullable(),
  view: z
    .object({
      sort: DonationSortSchema,
      filter: DonationFilterSchema,
      /** Missing = 50. */
      pageSize: DonationPageSizeSchema.optional(),
      /** true: the overview above the list is hidden. Missing = shown. */
      hideOverview: z.boolean().optional(),
    })
    .nullable(),
})
export type DonationReaderPrefs = z.infer<typeof DonationReaderPrefsSchema>
