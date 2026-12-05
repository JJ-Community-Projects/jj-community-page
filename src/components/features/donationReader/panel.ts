import { cn, tileSurface } from '../../ui/cn'

export type ReaderMode = 'user' | 'admin'

/**
 * A block of the reader. On the page canvas (user) a tile; inside the admin section, which is a
 * tile already, a plain ringed panel so tiles don't nest.
 */
export const panelClass = (mode: ReaderMode, extra?: string) =>
  cn(
    mode === 'user' ? [tileSurface, 'p-3 sm:p-4'] : 'rounded-tile ring-line p-3 ring-1',
    extra,
  )
