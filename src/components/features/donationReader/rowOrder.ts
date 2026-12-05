// Render order and focus while donation rows leave the list (see rowExit.ts). Pure, no Solid.

/**
 * The ids to render: `current` plus the `held` (leaving) ids it no longer has, each kept after the
 * row it followed in `prev`, so a refetch in the middle of an exit doesn't cut it short.
 */
export function holdLeaving(
  prev: readonly string[],
  current: readonly string[],
  held: ReadonlySet<string>,
): string[] {
  if (held.size === 0) return [...current]
  const out = [...current]
  const present = new Set(current)
  prev.forEach((id, i) => {
    if (!held.has(id) || present.has(id)) return
    let at = 0
    for (let j = i - 1; j >= 0; j--) {
      const before = out.indexOf(prev[j])
      if (before !== -1) {
        at = before + 1
        break
      }
    }
    out.splice(at, 0, id)
    present.add(id)
  })
  return out
}

/**
 * Where focus goes when the row `from` leaves while it has focus: the next row that stays, else
 * the previous one, else null (nothing left: the caller picks a heading).
 */
export function focusTargetId(
  order: readonly string[],
  from: string,
  leaves: (id: string) => boolean,
): string | null {
  const at = order.indexOf(from)
  if (at === -1) return null
  for (let i = at + 1; i < order.length; i++) if (!leaves(order[i])) return order[i]
  for (let i = at - 1; i >= 0; i--) if (!leaves(order[i])) return order[i]
  return null
}
