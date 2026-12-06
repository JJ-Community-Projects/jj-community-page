import { QueryClient } from '@tanstack/query-core'

/**
 * Module-level: survives remounts (admin section unmounts on collapse) and stays separate from the
 * admin dashboard's client. Shared by both reader islands.
 */
export const readerQueryClient = new QueryClient()
