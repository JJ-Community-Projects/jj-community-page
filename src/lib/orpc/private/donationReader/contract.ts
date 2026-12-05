import { oc, type } from '@orpc/contract'
import type { ClientDurableIterator } from '@orpc/experimental-durable-iterator/client'
import { z } from 'zod/v4'
import type { IDonationReaderCampaign } from '../../../../do/donationReader/types.ts'
import {
  CampaignIdSchema,
  DonationListPageSchema,
  DonationListQuerySchema,
  DonationReaderCampaignListSchema,
  DonationReaderOverviewSchema,
  DonationReaderPrefsSchema,
  DonationReaderStatusSchema,
} from '../../../schema/donationReader.ts'

// Donation reader: live Tiltify donations for admins and allow-listed testers.

export const DonationReaderAccessSchema = z.object({
  allowed: z.boolean(),
  admin: z.boolean(),
})

export type DonationReaderAccessResult = z.infer<
  typeof DonationReaderAccessSchema
>

/** One allow-listed tester. Name and slug are null when the user (or its Tiltify account) is gone. */
export const DonationReaderTesterSchema = z.object({
  userId: z.number().int().positive(),
  tiltifyName: z.string().nullable(),
  tiltifySlug: z.string().nullable(),
})

export type DonationReaderTester = z.infer<typeof DonationReaderTesterSchema>

const TesterListSchema = z.array(DonationReaderTesterSchema)

const TesterInputSchema = z.object({
  userId: z.number().int().positive(),
})

const CampaignInputSchema = z.object({ campaignId: CampaignIdSchema })

const CampaignsInputSchema = z.object({ force: z.boolean().optional() })

const ListInputSchema = z.object({
  campaignId: CampaignIdSchema,
  query: DonationListQuerySchema,
})

/** What `list` returns: a page (a bad cursor is a BAD_REQUEST, never a flag). */
const ListOutputSchema = DonationListPageSchema.omit({ invalidCursor: true })

const MarkReadInputSchema = z.object({
  campaignId: CampaignIdSchema,
  donationIds: z.array(z.string().min(1).max(64)).min(1).max(200),
  read: z.boolean(),
})

const MarkAllReadInputSchema = z.object({
  campaignId: CampaignIdSchema,
  /** completed_at bound, inclusive: what the reader has seen. */
  upTo: z.iso.datetime({ offset: true }),
})

const UpdatedSchema = z.object({ updated: z.number().int().nonnegative() })

const MarkAllReadOutputSchema = UpdatedSchema.extend({
  /** Undoes this "Mark all read" for 10 minutes; null when nothing (or too much) was marked. */
  undoToken: z.string().nullable(),
})

const UndoMarkAllReadInputSchema = z.object({
  campaignId: CampaignIdSchema,
  /** From the caller's own `markAllRead`. */
  token: z.uuid(),
})

const SetViewInputSchema = z.object({ view: DonationReaderPrefsSchema.shape.view })

const CampaignKindSchema = z.enum(['campaign', 'team'])

/** One Jingle Jam campaign in the admin picker. */
export const DonationReaderCampaignOptionSchema = z.object({
  id: z.string(),
  name: z.string(),
  ownerName: z.string().nullable(),
  url: z.string().nullable(),
  kind: CampaignKindSchema,
})

export type DonationReaderCampaignOption = z.infer<
  typeof DonationReaderCampaignOptionSchema
>

const CampaignOptionListSchema = z.array(DonationReaderCampaignOptionSchema)

const ResolveUrlInputSchema = z.object({ url: z.string().min(1).max(300) })

/**
 * The campaign a Tiltify link, `@user/slug`, `+team/slug`, campaign id or Jingle Jam streamer slug
 * points at; null when it isn't found. `status` is null for a stored Jingle Jam campaign (the
 * tracker doesn't keep it).
 */
export const DonationReaderResolvedCampaignSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    kind: CampaignKindSchema,
    status: z.string().nullable(),
    url: z.string().nullable(),
  })
  .nullable()

// Any logged-in user: decides whether the dashboard shows the donation reader card
const access = oc.output(DonationReaderAccessSchema)

// --- Reader (admins and allow-listed testers). Campaign-scoped calls: admins any campaign,
// testers only campaigns in their own Tiltify list (else FORBIDDEN). ---

// The caller's own campaigns (personal, team, their teams' campaigns), Jingle Jam ones marked
const campaigns = oc
  .input(CampaignsInputSchema)
  .output(DonationReaderCampaignListSchema)

// Opens the campaign (Tiltify subscription + backfill) and hands out its channel token
const subscribe = oc
  .input(CampaignInputSchema)
  .output(type<ClientDurableIterator<IDonationReaderCampaign, never>>())

const status = oc.input(CampaignInputSchema).output(DonationReaderStatusSchema)

// Counts over the whole campaign (total, last 12 hours, read, unread), whatever the filter
const overview = oc.input(CampaignInputSchema).output(DonationReaderOverviewSchema)

const list = oc.input(ListInputSchema).output(ListOutputSchema)

const markRead = oc.input(MarkReadInputSchema).output(UpdatedSchema)

const markAllRead = oc.input(MarkAllReadInputSchema).output(MarkAllReadOutputSchema)

// Unmarks what the caller's own "Mark all read" marked (and nobody marked again since), within 10
// minutes; NOT_FOUND when the token is unknown, expired, used or someone else's
const undoMarkAllRead = oc.input(UndoMarkAllReadInputSchema).output(UpdatedSchema)

const prefs = oc.output(DonationReaderPrefsSchema)

const setView = oc.input(SetViewInputSchema)

// --- Admin: manage the tester allow-list ---
const testers = oc.output(TesterListSchema)

const addTester = oc.input(TesterInputSchema).output(TesterListSchema)

const removeTester = oc.input(TesterInputSchema).output(TesterListSchema)

// --- Admin: pick any Jingle Jam campaign, or any campaign by its Tiltify link ---
const campaignOptions = oc.output(CampaignOptionListSchema)

// Resolves what an admin pasted or put into `?campaign=` (`url` keeps its name but takes any of
// these): a Tiltify campaign link, `@user/slug` or `+team/slug` (URL-encoded or not) or a campaign
// id, all looked up on Tiltify; or a bare Tiltify user slug, that streamer's stored Jingle Jam
// campaign (no Tiltify request). BAD_REQUEST for anything else.
const resolveUrl = oc
  .input(ResolveUrlInputSchema)
  .output(DonationReaderResolvedCampaignSchema)

export const donationReaderContract = {
  access,
  campaigns,
  subscribe,
  status,
  overview,
  list,
  markRead,
  markAllRead,
  undoMarkAllRead,
  prefs,
  setView,
  admin: {
    testers,
    addTester,
    removeTester,
    campaignOptions,
    resolveUrl,
  },
}
