import { env } from 'cloudflare:workers'
import { ORPCError } from '@orpc/server'
import { dbMiddleware } from './dbMiddleware.ts'
import { authMiddleware } from './authMiddleware.ts'
import { getDonationReaderAccess } from '../../services/donationReaderAccess.ts'

/**
 * Every logged-in user: anonymous → UNAUTHORIZED, logged in but not allowed → FORBIDDEN.
 * Keeps authMiddleware's context and `db`; adds `donationReaderAdmin`.
 */
export const donationReaderAccessMiddleware = dbMiddleware
  .concat(authMiddleware)
  .concat(async ({ context, next }) => {
    const access = await getDonationReaderAccess(env, context.userId)
    if (!access.allowed) {
      throw new ORPCError('FORBIDDEN', { message: 'No donation reader access' })
    }
    return next({
      context: {
        donationReaderAdmin: access.admin,
      },
    })
  })
