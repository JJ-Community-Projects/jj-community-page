import { reference } from 'astro:content'
import { z } from 'astro/zod'
import { IANAZone } from 'luxon'

const DateSchema = z.coerce.date().or(z.string().transform((v) => new Date(v)))

export const StreamBackgroundSchema = z.object({
  colors: z
    .array(
      z
        .string()
        .regex(
          new RegExp('#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{8}|[A-Fa-f0-9]{3})'),
          'Must be a hex color',
        ),
    )
    .optional(),
  orientation: z.enum(['TD', 'LR', 'RL', 'DT', 'TLBR', 'TRBL']).default('TD'),
})

export const VodSchema = z.object({
  type: z.enum(['youtube', 'twitch']).default('youtube'),
  label: z.string().optional(),
  link: z.url(),
})

export const StreamSchema = z.object({
  /** Optional: many headliners are only their main creator; the loaders then use that creator's name. */
  title: z.string().optional(),
  /** Poster line breaks for the Yogs grid tile */
  titleLines: z.array(z.string()).optional(),
  subtitle: z.string().optional(),
  description: z.string().optional(),
  markdownDescription: z.string().optional(),
  start: DateSchema,
  end: DateSchema,
  /** The time isn't announced yet: start / end only place the stream in its day (shown as "TBD"). */
  timeTBD: z.boolean().optional(),
  creators: z.array(reference('creators')).optional(),
  vods: z.array(VodSchema).optional(),
  style: z.object({
    background: StreamBackgroundSchema.default({
      colors: ['#000000', '#ffffff'],
      orientation: 'TD',
    }),
    tileSize: z.number().default(1),
  }),
  owner: reference('creators').optional(),
})

export const ScheduleDaySchema = z.object({
  date: DateSchema,
  streams: z.array(StreamSchema),
})

export const CreatorSchema = z.object({
  name: z.string(),
  type: z.enum(['yogs', 'best_of', 'staff', 'friend']).default('yogs'),
  link: z.url().optional(),
  twitchUser: reference('twitchUser').optional(),
  birthdate: DateSchema.optional(),
  bio: z.string().optional(),
  links: z
    .array(
      z.object({
        name: z.string(),
        url: z.url(),
        type: z.string().optional(),
        avatar: z.string().optional(),
      }),
    )
    .optional(),
  related: z.array(reference('creators')).optional(),
  profileImage: z
    .object({
      small: z.string().optional(),
      medium: z.string().optional(),
      large: z.string().optional(),
    })
    .optional(),
  style: z
    .object({
      primaryColor: z
        .string()
        .regex(
          new RegExp('#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{8}|[A-Fa-f0-9]{3})'),
          'Must be a hex color',
        )
        .optional(),
      secondaryColor: z
        .string()
        .regex(
          new RegExp('#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{8}|[A-Fa-f0-9]{3})'),
          'Must be a hex color',
        )
        .optional(),
    })
    .optional(),
})

export const TwitchUserSchema = z.object({
  id: z.string(),
  login: z.string(),
  display_name: z.string(),
  description: z.string(),
  profile_image_url: z.string(),
})

export const ScheduleWeekSchema = z.object({
  week: z.number(),
  days: z.array(reference('scheduleDays')),
})

export const ScheduleSchema = z.object({
  title: z.string().default('Schedule'),
  visible: z.boolean().default(true),
  timezone: z
    .string()
    .default('Europe/London')
    .refine((v) => {
      return IANAZone.isValidZone(v)
    }, 'Must be a valid IANA timezone. See https://en.wikipedia.org/wiki/List_of_tz_database_time_zones for a list of valid timezones'),
  times: z.array(
    z.object({
      start: DateSchema,
      end: DateSchema,
    }),
  ),
  weeks: z.array(ScheduleWeekSchema),
  updatedAt: z.date().optional(),
})

export const CharityStaticSchema = z.object({
  tiltify_id: z.string(),
  name: z.string(),
  description: z.string(),
  website: z.string().optional(),
  websites: z.object({
    discord: z.string().optional(),
    twitter: z.string().optional(),
    instagram: z.string().optional(),
    tiktok: z.string().optional(),
    facebook: z.string().optional(),
    youtube: z.string().optional(),
    twitch: z.string().optional(),
  }),
})

export const CharitiesStaticSchema = z.object({
  charities: z.array(CharityStaticSchema),
})

/** A creator's own campaign page, `https://tiltify.com/@<user>/<campaign>`; team campaigns (`/+<team>/…`) don't count. */
export const PERSONAL_TILTIFY_CAMPAIGN = /^https:\/\/tiltify\.com\/@[^/?#]+\/[^/?#]+$/

export const TiltifyCampaignSchema = z.object({
  name: z.string(),
  url: z
    .url()
    .regex(PERSONAL_TILTIFY_CAMPAIGN, 'Must be a personal campaign: https://tiltify.com/@<user>/<campaign>'),
})

/** `tiltifyCampaigns/<year>.yaml`: each creator's own campaign of that year, by creator id. */
export const TiltifyCampaignsSchema = z.object({
  campaigns: z.record(z.string(), TiltifyCampaignSchema),
})

export type CharityStatic = z.infer<typeof CharityStaticSchema>
export type CharitiesStatic = z.infer<typeof CharitiesStaticSchema>
