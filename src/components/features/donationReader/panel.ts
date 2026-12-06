import { cn, tileSurface } from '../../ui/cn'

export type ReaderMode = 'user' | 'admin'

/** User: a tile on the canvas. Admin: a ringed panel, since the admin section is already a tile. */
export const panelClass = (mode: ReaderMode, extra?: string) =>
  cn(
    mode === 'user' ? [tileSurface, 'p-3 sm:p-4'] : 'rounded-tile ring-line p-3 ring-1',
    extra,
  )
