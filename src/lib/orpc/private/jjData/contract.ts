import z from 'zod/v4'
import { oc } from '@orpc/contract'
import { SimplePublicTagSchema } from '../../public/schemas/tags.ts'

// JJRaised schema (used inside JJCause)
const CurrenciesSchema = z.object({
  gbp: z.number(),
  gbpFormatted: z.string(),
  usd: z.number(),
  usdFormatted: z.string(),
  euro: z.number(),
  euroFormatted: z.string(),
})

export type Currencies = z.infer<typeof CurrenciesSchema>

const JJRaisedSchema = z.object({
  yogscast: CurrenciesSchema.optional(),
  fundraisers: CurrenciesSchema.optional(),
  total: CurrenciesSchema.optional(),
})

export type JJRaised = z.infer<typeof JJRaisedSchema>

// JJCause schema
export const JJCauseSchema = z.object({
  id: z.string(),
  name: z.string(),
  logo: z.url(), // logo is always a URL
  description: z.string(),
  color: z.string().optional(),
  url: z.url(),
  donateUrl: z.url(),
  raised: CurrenciesSchema,
})

export const SimpleCampaignTag = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  color: z.string(),
  usage: z.number(),
})

export type SimpleCampaignTag = z.infer<typeof SimpleCampaignTag>

const JJCampaignSchema = z.object({
  campaignName: z.string(),
  tiltifyUrl: z.string(),
  tiltifySlug: z.string(),
  tiltifyName: z.string(),
  tiltifyDescription: z.string().optional(),
  tiltifyCauseId: z.string().nullable(),
  avatar: z.string(), // twitch image if available or tiltify image
  raised: CurrenciesSchema,
  twitch: z.string().optional(),
  isTwitchLive: z.boolean(),
  youtube: z.string().optional(),
  scheduleUrl: z.string().optional(),
  // NEW tags for the user
  tags: z.array(SimpleCampaignTag).default([]),
  hasActiveDonationMatch: z.boolean().default(false),
  donationMatchStartsAt: z.date().nullable().default(null),
})

export const JJCampaignsSchema = z.object({
  count: z.number(),
  list: z.array(JJCampaignSchema),
})

// --- Inferred TS types (optional, matches your interfaces) ---
export type JJCauseType = z.infer<typeof JJCauseSchema>
export type JJCampaignType = z.infer<typeof JJCampaignSchema>
export type JJCampaignsType = z.infer<typeof JJCampaignsSchema>
const UserDisplaySchema = z.object({
  /** Unique identifier from the users table */
  userId: z.number(),
  /** Primary streaming platform preference (twitch, youtube, tiktok) */
  primaryLiveStream: z.string(),
  /** Account creation timestamp */
  createdAt: z.date(),
  /** Display name, typically from the primary streaming platform */
  username: z.string(),
  /** Profile image URL from the streaming platform */
  profileImage: z.string(),
  /** Twitch login username, null if no Twitch account linked */
  twitchLogin: z.string().nullable(),
  /** Youtube channel URL */
  youtubeUrl: z.string().optional().nullable(),
  /** Tiltify fundraising profile slug */
  tiltifySlug: z.string(),
  /** Full Tiltify profile URL for fundraising campaigns */
  tiltifyUrl: z.string(),
  /** Custom primary brand color from userStyles table */
  primaryColor: z.string().nullable(),
  /** Custom accent color from userStyles table */
  accentColor: z.string().nullable(),
})
export type UserDisplay = z.infer<typeof UserDisplaySchema>
const StreamTagSchema = z.object({
  /** Tag display name */
  name: z.string(),
  /** URL-friendly tag identifier */
  slug: z.string(),
  /** Hex color code for tag display */
  color: z.string(),
})
export const StreamSchema = z.object({
  /** Unique identifier for the stream */
  id: z.number().int(),
  /** ID of the schedule this stream belongs to */
  scheduleId: z.number().int(),
  /** ID of the user who created this stream */
  createdBy: z.number().int(),
  /** Display title of the stream */
  title: z.string(),
  /** Whether this stream is publicly visible */
  visible: z.boolean(),
  /** Optional subtitle for additional context */
  subtitle: z.string().nullable(),
  /** Optional detailed description of the stream content */
  description: z.string().nullable(),
  /** Optional YouTube VOD URL for recorded content */
  youtubeVodUrl: z.string().nullable(),
  /** Optional Twitch VOD URL for recorded content */
  twitchVodUrl: z.string().nullable(),
  /** Stream start timestamp */
  start: z.date(),
  /** Stream end timestamp */
  end: z.date(),
  /** Array of tags associated with this stream */
  tags: z.array(StreamTagSchema),
  /** Array of users participating in this stream */
  participants: z.array(UserDisplaySchema),
  /** Is the time set for this stream TBD? (true if start or end is null) **/
  isTimeTBD: z.boolean().optional().default(false),
})

export type Stream = z.infer<typeof StreamSchema>

export const UserStreamSchema = z.object({
  stream: StreamSchema,
  owner: UserDisplaySchema.optional(),
})

export type UserStream = z.infer<typeof UserStreamSchema>

export const UserStreamsSchema = z.object({
  count: z.number(),
  streams: z.array(UserStreamSchema),
})

// List endpoints (existing)
const campaignsContract = oc.output(JJCampaignsSchema)

const causesContract = oc.output(
  z.object({
    count: z.number(),
    causes: z.array(JJCauseSchema),
  }),
)

const upcomingStreamsContract = oc.output(UserStreamsSchema)
export const UserWithInfoTags = SimplePublicTagSchema.extend({
  tagId: z.number(),
  usage: z.number(),
})

export type UserWithInfoTags = z.infer<typeof UserWithInfoTags>
export const UserWithInfo = UserDisplaySchema.extend({
  tags: z.array(UserWithInfoTags),
  scheduleUrl: z.string().optional(),
})
export type UserWithInfo = z.infer<typeof UserWithInfo>

const getAllUsersWithInfoContract = oc.output(z.array(UserWithInfo))

const OverviewSchema = z.object({
  raised: JJRaisedSchema,
  collections: z.object({
    redeemed: z.number(),
    total: z.number(),
  }),
  donations: z.number(),
  date: z.date(),
})

export type Overview = z.infer<typeof OverviewSchema>

const overviewContract = oc
  .output(OverviewSchema)

const ScheduleDaySchema = z.object({
  /** Date object for the day */
  day: z.date(),
  /** Array of streams occurring on this day, sorted by start time */
  streams: z.array(UserStreamSchema),
});

export type ScheduleDay = z.infer<typeof ScheduleDaySchema>

const FullScheduleSchema = z.object({
  /** Streams organized by day for calendar-style display */
  days: z.array(ScheduleDaySchema),
  streams: z.array(UserStreamSchema),
});

export type FullCommunitySchedule = z.infer<typeof FullScheduleSchema>


const fullScheduleContract = oc.output(FullScheduleSchema)

// The stream's colour from the headliner content (its card in the official graphic)
const headlinerContract = oc.output(
  z.array(UserStreamSchema.extend({ color: z.string().optional() })),
)

// Community page: top N campaigns ∪ all account holders, merged by lowercased Tiltify slug
const CommunityCharitySchema = z.object({
  id: z.string(),
  name: z.string(),
  logo: z.string(),
})

export const CommunityFundraiserSchema = z.object({
  /** Lowercased Tiltify slug: merge key and list key */
  key: z.string(),
  name: z.string(),
  avatar: z.string(),
  charity: CommunityCharitySchema.nullable(),
  /** null: account without a JJ campaign this year */
  raised: CurrenciesSchema.nullable(),
  /** Campaign page, else the Tiltify profile */
  tiltifyUrl: z.string(),
  /** `/${slug}` for account holders only */
  profileUrl: z.string().nullable(),
  twitchUrl: z.string().nullable(),
  isLive: z.boolean(),
  hasActiveDonationMatch: z.boolean(),
  tags: z.array(SimpleCampaignTag),
})

export type CommunityFundraiser = z.infer<typeof CommunityFundraiserSchema>

export const CommunityListSchema = z.object({
  count: z.number(),
  topN: z.number(),
  /** Sorted: live → dono match → raised (GBP desc) → name */
  list: z.array(CommunityFundraiserSchema),
})

export type CommunityList = z.infer<typeof CommunityListSchema>

const communityListContract = oc.output(CommunityListSchema)

export const contracts = {
  campaignsContract,
  causesContract,
  upcomingStreamsContract,
  getAllUsersWithInfoContract,
  overviewContract,
  fullScheduleContract,
  headlinerContract,
  communityListContract,
}
