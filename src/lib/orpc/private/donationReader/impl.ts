import { implement, ORPCError } from '@orpc/server'
import { DurableIterator } from '@orpc/experimental-durable-iterator'
import { and, eq, inArray } from 'drizzle-orm'
import {
  donationReaderContract,
  type DonationReaderTester,
} from './contract.ts'
import { authMiddleware } from '../../middleware/authMiddleware.ts'
import { adminAuthMiddleware } from '../../middleware/authAdminMiddleware.ts'
import { donationReaderAccessMiddleware } from '../../middleware/donationReaderAccessMiddleware.ts'
import type { JJDrizzleDatabase } from '../../../db/db.ts'
import { accounts, users } from '../../../db/schema/auth-schema.ts'
import { chunk } from '../../../../do/utils/chunk.ts'
import {
  addDonationReaderTester,
  getDonationReaderAccess,
  getDonationReaderTesterIds,
  removeDonationReaderTester,
} from '../../../services/donationReaderAccess.ts'
import {
  type CampaignKind,
  jingleJamCampaignKind,
  jingleJamCampaignOptions,
  markJingleJamCampaigns,
  parseTiltifyCampaignRef,
  resolveTiltifyCampaign,
} from '../../../services/donationReaderCampaigns.ts'
import { TiltifyHttpError } from '../../../external-apis/tiltify/index.ts'
import {
  donationReaderCampaignStub,
  donationReaderUserStub,
  donationsChannel,
} from '../../../../do/donationReader/channels.ts'
import type { IDonationReaderCampaign } from '../../../../do/donationReader/types.ts'
import type { DonationReaderCampaignList } from '../../../schema/donationReader.ts'

const os = implement(donationReaderContract)

// D1 allows at most 100 bound parameters per statement (one more is the provider).
const IDS_PER_QUERY = 90

/** Tiltify name + slug for every id, in the given order; ids without an account get nulls. */
async function testerList(
  db: JJDrizzleDatabase,
  ids: number[],
): Promise<DonationReaderTester[]> {
  if (ids.length === 0) return []
  const byId = new Map<number, { name: string; slug: string | null }>()
  for (const part of chunk(ids, IDS_PER_QUERY)) {
    const rows = await db
      .select({
        userId: accounts.userId,
        name: accounts.providerUsername,
        slug: accounts.tiltifySlug,
      })
      .from(accounts)
      .where(
        and(eq(accounts.provider, 'tiltify'), inArray(accounts.userId, part)),
      )
      .all()
    for (const row of rows)
      byId.set(row.userId, { name: row.name, slug: row.slug })
  }
  return ids.map((userId) => ({
    userId,
    tiltifyName: byId.get(userId)?.name ?? null,
    tiltifySlug: byId.get(userId)?.slug ?? null,
  }))
}

/**
 * Channel token lifetime. Every renewal calls `subscribe` again, which re-opens the campaign and
 * queues a Tiltify gap-fill, so renewals are kept rare.
 */
const TOKEN_TTL_SECONDS = 1800

/** A forced campaign list refresh is ignored while the list is younger than this. */
const FORCE_MIN_AGE_MS = 60_000

/** What the reader procedures need from the donationReaderAccessMiddleware context. */
type ReaderContext = {
  env: Env
  userId: number
  tiltifyId: string
  donationReaderAdmin: boolean
}

function tiltifyUserId(context: ReaderContext): string {
  if (!context.tiltifyId) {
    throw new ORPCError('FORBIDDEN', { message: 'No Tiltify account' })
  }
  return context.tiltifyId
}

/** The user object rejects when Tiltify fails and nothing is cached. */
function campaignListUnavailable(error: unknown) {
  console.error('[donation-reader] campaign list unavailable', {
    status: error instanceof TiltifyHttpError ? error.status : null,
    error: error instanceof Error ? error.name : 'unknown',
  })
  return new ORPCError('SERVICE_UNAVAILABLE', {
    message: 'Campaign list unavailable, try again shortly',
  })
}

/** The campaign's kind from the caller's own list; null when it isn't one of theirs. */
async function ownCampaignKind(
  context: ReaderContext,
  campaignId: string,
): Promise<CampaignKind | null> {
  const tiltifyId = tiltifyUserId(context)
  try {
    return await donationReaderUserStub(context.env, context.userId).campaignKind({
      tiltifyUserId: tiltifyId,
      campaignId,
    })
  } catch (error) {
    throw campaignListUnavailable(error)
  }
}

/**
 * Admins may read any campaign; testers only campaigns in their own Tiltify list (FORBIDDEN
 * otherwise). For a tester the campaign's kind comes back too (from the same lookup).
 */
async function assertCampaignAccess(
  context: ReaderContext,
  campaignId: string,
): Promise<{ kind?: CampaignKind }> {
  if (context.donationReaderAdmin) return {}
  const kind = await ownCampaignKind(context, campaignId)
  if (!kind) {
    throw new ORPCError('FORBIDDEN', { message: 'Not one of your campaigns' })
  }
  return { kind }
}

/**
 * An admin's hint for `open()`: the stored Jingle Jam campaign's type, else the admin's own list,
 * else none (the campaign object then reads the kind from Tiltify).
 */
async function adminCampaignKind(
  context: ReaderContext,
  campaignId: string,
): Promise<CampaignKind | undefined> {
  const jj = await jingleJamCampaignKind(context.env, campaignId)
  if (jj) return jj
  if (!context.tiltifyId) return undefined
  try {
    const own = await donationReaderUserStub(context.env, context.userId).campaignKind({
      tiltifyUserId: context.tiltifyId,
      campaignId,
    })
    return own ?? undefined
  } catch {
    return undefined
  }
}

async function ownCampaignList(
  context: ReaderContext,
  force: boolean,
): Promise<DonationReaderCampaignList> {
  const tiltifyId = tiltifyUserId(context)
  const stub = donationReaderUserStub(context.env, context.userId)
  try {
    const list = await stub.campaigns({ tiltifyUserId: tiltifyId })
    // force: refetch only when the list isn't brand new (and Tiltify didn't just fail)
    if (force && !list.stale && Date.now() - list.fetchedAt >= FORCE_MIN_AGE_MS) {
      return await stub.campaigns({ tiltifyUserId: tiltifyId, force: true })
    }
    return list
  } catch (error) {
    throw campaignListUnavailable(error)
  }
}

const access = os.access
  .use(authMiddleware)
  .handler(async ({ context }) =>
    getDonationReaderAccess(context.env, context.userId),
  )

const testers = os.admin.testers
  .use(adminAuthMiddleware)
  .handler(async ({ context }) =>
    testerList(context.db, await getDonationReaderTesterIds(context.env)),
  )

const addTester = os.admin.addTester
  .use(adminAuthMiddleware)
  .handler(async ({ context, input }) => {
    const user = await context.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, input.userId))
      .get()
    if (!user) {
      throw new ORPCError('NOT_FOUND', { message: 'User not found' })
    }
    return testerList(
      context.db,
      await addDonationReaderTester(context.env, input.userId),
    )
  })

const removeTester = os.admin.removeTester
  .use(adminAuthMiddleware)
  .handler(async ({ context, input }) =>
    testerList(
      context.db,
      await removeDonationReaderTester(context.env, input.userId),
    ),
  )

// --- Reader ---

const campaigns = os.campaigns
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    const list = await ownCampaignList(context, input.force ?? false)
    return {
      ...list,
      campaigns: await markJingleJamCampaigns(context.env, list.campaigns),
    }
  })

const subscribe = os.subscribe
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    const { campaignId } = input
    const allowed = await assertCampaignAccess(context, campaignId)
    const kind = allowed.kind ?? (await adminCampaignKind(context, campaignId))
    // Subscription + backfill before the token: the socket then finds the campaign open
    await donationReaderCampaignStub(context.env, campaignId).open({ campaignId, kind })
    await donationReaderUserStub(context.env, context.userId).setLastCampaign(campaignId)
    return new DurableIterator<IDonationReaderCampaign>(donationsChannel(campaignId), {
      signingKey: context.env.ORPC_DEI_SIGNING_KEY,
      tokenTTLSeconds: TOKEN_TTL_SECONDS,
    })
  })

const status = os.status
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    return donationReaderCampaignStub(context.env, input.campaignId).status()
  })

const overview = os.overview
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    return donationReaderCampaignStub(context.env, input.campaignId).overview()
  })

const list = os.list
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    const page = await donationReaderCampaignStub(context.env, input.campaignId).list(
      input.query,
    )
    if (page.invalidCursor) {
      throw new ORPCError('BAD_REQUEST', { message: 'Invalid cursor' })
    }
    return { items: page.items, nextCursor: page.nextCursor, total: page.total }
  })

const markRead = os.markRead
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    return donationReaderCampaignStub(context.env, input.campaignId).markRead({
      donationIds: input.donationIds,
      read: input.read,
      userId: context.userId,
    })
  })

const markAllRead = os.markAllRead
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    return donationReaderCampaignStub(context.env, input.campaignId).markAllRead({
      upTo: input.upTo,
      userId: context.userId,
    })
  })

const undoMarkAllRead = os.undoMarkAllRead
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await assertCampaignAccess(context, input.campaignId)
    const result = await donationReaderCampaignStub(context.env, input.campaignId).undoMarkAll({
      token: input.token,
      userId: context.userId,
    })
    if (result.expired) {
      throw new ORPCError('NOT_FOUND', { message: 'Nothing to undo' })
    }
    return { updated: result.updated }
  })

const prefs = os.prefs
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context }) =>
    donationReaderUserStub(context.env, context.userId).getPrefs(),
  )

const setView = os.setView
  .use(donationReaderAccessMiddleware)
  .handler(async ({ context, input }) => {
    await donationReaderUserStub(context.env, context.userId).setView(input.view)
  })

// --- Admin: campaign picker ---

const campaignOptions = os.admin.campaignOptions
  .use(adminAuthMiddleware)
  .handler(async ({ context }) => jingleJamCampaignOptions(context.env))

const resolveUrl = os.admin.resolveUrl
  .use(adminAuthMiddleware)
  .handler(async ({ context, input }) => {
    const ref = parseTiltifyCampaignRef(input.url)
    if (!ref) {
      throw new ORPCError('BAD_REQUEST', {
        message:
          'Not a Tiltify campaign link, @user/slug, +team/slug, campaign id or Jingle Jam streamer slug',
      })
    }
    try {
      return await resolveTiltifyCampaign(context.env, ref)
    } catch (error) {
      console.error('[donation-reader] resolving a campaign link failed', {
        status: error instanceof TiltifyHttpError ? error.status : null,
        error: error instanceof Error ? error.name : 'unknown',
      })
      throw new ORPCError('SERVICE_UNAVAILABLE', {
        message: 'Tiltify unavailable, try again shortly',
      })
    }
  })

export const donationReaderRouter = {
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
