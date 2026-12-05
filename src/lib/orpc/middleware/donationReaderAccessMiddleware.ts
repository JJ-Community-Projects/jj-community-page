import { env } from 'cloudflare:workers'
import { ORPCError } from '@orpc/server'
import { dbMiddleware } from './dbMiddleware.ts'
import { authMiddleware } from './authMiddleware.ts'
import { getDonationReaderAccess } from '../../services/donationReaderAccess.ts'

/**
 * Donation reader procedures: admins and allow-listed testers only.
 * Anonymous → UNAUTHORIZED (authMiddleware), logged in but not allowed → FORBIDDEN.
 * Keeps the context authMiddleware sets (`userId`, `user`, ...) and `db`, and adds `donationReaderAdmin`.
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
