import { QueryClient } from '@tanstack/query-core'

/**
 * The reader's own cache, created once: it outlives a remount (the admin section unmounts its
 * content on collapse) and stays separate from the admin dashboard's client it is nested in.
 * Shared by the reader islands (regular and focused view).
 */
export const readerQueryClient = new QueryClient()
