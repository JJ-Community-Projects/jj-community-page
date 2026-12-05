import { eq } from 'drizzle-orm'
import { getDB } from '../db/db.ts'
import { users } from '../db/schema/auth-schema.ts'

/**
 * Donation reader access: admins (`users.role = 'admin'`) plus the testers admins allow-list in
 * `/admin`. The allow-list is a ConfigDO string config holding a JSON array of user ids.
 * Used by the oRPC middleware and by Astro pages, so it takes `env` + a user id, not a context.
 */
export const DONATION_READER_ALLOWLIST_KEY = 'donationReader:allowedUserIds'

export type DonationReaderAccess = { allowed: boolean; admin: boolean }

function configStub(env: Env) {
  return env.ConfigDO.get(env.ConfigDO.idFromName('ConfigDO'))
}

/** Positive integer ids, deduplicated and sorted ascending. */
function normalizeIds(ids: unknown[]): number[] {
  const valid = ids.filter(
    (id): id is number =>
      typeof id === 'number' && Number.isInteger(id) && id > 0,
  )
  return [...new Set(valid)].sort((a, b) => a - b)
}

/** A missing, non-string or malformed value is an empty list. */
function parseIds(raw: unknown): number[] {
  if (typeof raw !== 'string') return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? normalizeIds(parsed) : []
  } catch {
    return []
  }
}

export async function isDonationReaderAdmin(
  env: Env,
  userId: number,
): Promise<boolean> {
  const row = await getDB(env)
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return row?.role === 'admin'
}

export async function getDonationReaderTesterIds(env: Env): Promise<number[]> {
  return parseIds(
    await configStub(env).getStringConfig(DONATION_READER_ALLOWLIST_KEY),
  )
}

async function writeTesterIds(env: Env, ids: number[]): Promise<number[]> {
  const next = normalizeIds(ids)
  await configStub(env).setStringConfig(
    DONATION_READER_ALLOWLIST_KEY,
    JSON.stringify(next),
  )
  return next
}

/** Idempotent; returns the new list (sorted). */
export async function addDonationReaderTester(
  env: Env,
  userId: number,
): Promise<number[]> {
  const ids = await getDonationReaderTesterIds(env)
  return writeTesterIds(env, [...ids, userId])
}

/** Removing an id that isn't listed is a no-op; returns the new list (sorted). */
export async function removeDonationReaderTester(
  env: Env,
  userId: number,
): Promise<number[]> {
  const ids = await getDonationReaderTesterIds(env)
  return writeTesterIds(
    env,
    ids.filter((id) => id !== userId),
  )
}

export async function getDonationReaderAccess(
  env: Env,
  userId: number | null | undefined,
): Promise<DonationReaderAccess> {
  if (userId == null) return { allowed: false, admin: false }
  if (await isDonationReaderAdmin(env, userId))
    return { allowed: true, admin: true }
  const testers = await getDonationReaderTesterIds(env)
  return { allowed: testers.includes(userId), admin: false }
}
