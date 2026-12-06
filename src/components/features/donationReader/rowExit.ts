import { batch, createSignal, onCleanup, untrack } from 'solid-js'
import type { QueryKey } from '@tanstack/solid-query'

// Exit of rows leaving the visible list: fade while the grid track collapses, so rows below close
// the gap with the fade. Row stays in the cache until the exit ends.
// WAAPI, not CSS classes: `finished` is awaited, a cancelled exit reverses from where it is, and
// reduced motion is read at start. Fade is compositor-only; collapse animates only leaving rows.

/** `--ease-out-strong` in global.css. */
const EASE_OUT_STRONG = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** As `--animate-fade-out`: faded before the gap fully closes. */
const FADE_MS = 150
/** As the accordion tokens. */
const COLLAPSE_MS = 200
/** Extra wait for an animation that never finishes (hidden tab, detached element). */
const FALLBACK_MS = 150

type Exit<T> = {
  row: T
  key: QueryKey
  el: HTMLElement | null
  animations: Animation[]
  timer?: ReturnType<typeof setTimeout>
}

export type EndedExit = { id: string; key: QueryKey }

/** The `li`'s only child: fades and is clipped while the track shrinks. */
const bodyOf = (el: HTMLElement) =>
  el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null

function animateOut(el: HTMLElement, reduce: boolean): Animation[] {
  const body = bodyOf(el)
  if (!body) return []
  // Let the track shrink below content height; only now, at rest it would clip the card's ring
  body.style.overflow = 'hidden'
  body.style.minHeight = '0'
  body.style.transformOrigin = 'top'
  const timing = { easing: EASE_OUT_STRONG, fill: 'forwards' as const }
  // Reduced motion: plain fade, no movement
  const fade = body.animate(
    reduce ? { opacity: [1, 0] } : { opacity: [1, 0], transform: ['none', 'scale(0.98)'] },
    { ...timing, duration: FADE_MS },
  )
  if (reduce) return [fade]
  const collapse = el.animate(
    { gridTemplateRows: ['1fr', '0fr'] },
    { ...timing, duration: COLLAPSE_MS },
  )
  return [collapse, fade]
}

function resetStyles(el: HTMLElement | null) {
  const body = el && bodyOf(el)
  if (!body) return
  body.style.overflow = ''
  body.style.minHeight = ''
  body.style.transformOrigin = ''
}

/**
 * Row exits of one list. `leave` needs focus already off the rows; `onEnd` gets ended rows to drop
 * from the cache. Ended rows stay `gone` until `release`. Once per panel; cleanup ends open exits.
 */
export function createRowExits<T>(options: {
  /** The row's rendered `li`, or null. */
  element: (id: string) => HTMLElement | null
  onEnd: (ended: EndedExit[]) => void
}) {
  const exits = new Map<string, Exit<T>>()
  const [leaving, setLeaving] = createSignal<ReadonlySet<string>>(new Set())
  const [gone, setGone] = createSignal<ReadonlySet<string>>(new Set())
  /** Animations playing back in after `cancel`. */
  const returning = new Set<Animation>()
  let ended: EndedExit[] = []

  const syncLeaving = () => setLeaving(new Set(exits.keys()))

  const flush = () => {
    const done = ended
    ended = []
    if (done.length > 0) options.onEnd(done)
  }

  const end = (id: string, exit: Exit<T>) => {
    if (exits.get(id) !== exit) return
    clearTimeout(exit.timer)
    exits.delete(id)
    batch(() => {
      setGone((ids) => new Set(ids).add(id))
      syncLeaving()
    })
    // No longer rendered: drop the held end state
    exit.animations.forEach((animation) => animation.cancel())
    // Exits ending together (Mark all read) leave the cache in one go
    if (ended.push({ id, key: exit.key }) === 1) queueMicrotask(flush)
  }

  const leave = (items: readonly { id: string; row: T }[], key: QueryKey) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const goneIds = untrack(gone)
    let added = false
    for (const { id, row } of items) {
      if (exits.has(id) || goneIds.has(id)) continue
      const el = options.element(id)
      if (el) el.inert = true
      const animations = el ? animateOut(el, reduce) : []
      const exit: Exit<T> = { row, key, el, animations }
      exits.set(id, exit)
      added = true
      // `finished` never fires in a hidden tab or for a detached element
      const wait = animations.length === 0 ? 0 : (reduce ? FADE_MS : COLLAPSE_MS) + FALLBACK_MS
      exit.timer = setTimeout(() => end(id, exit), wait)
      if (animations.length > 0) {
        Promise.all(animations.map((animation) => animation.finished)).then(
          () => end(id, exit),
          () => {},
        )
      }
    }
    if (added) syncLeaving()
  }

  /** Change failed: rows play back in from where they are. */
  const cancel = (ids: readonly string[]) => {
    let changed = false
    for (const id of ids) {
      const exit = exits.get(id)
      if (!exit) continue
      clearTimeout(exit.timer)
      exits.delete(id)
      changed = true
      const { el, animations } = exit
      if (el) el.inert = false
      if (animations.length === 0) continue
      animations.forEach((animation) => {
        animation.reverse()
        returning.add(animation)
      })
      Promise.all(animations.map((animation) => animation.finished)).then(
        () => {
          animations.forEach((animation) => {
            animation.cancel()
            returning.delete(animation)
          })
          resetStyles(el)
        },
        () => {},
      )
    }
    if (changed) syncLeaving()
  }

  /** View changed (rows may belong there): cancel all exits, return them to drop from the old list. */
  const stopAll = (): EndedExit[] => {
    const stopped = [...exits].map(([id, exit]) => ({ id, key: exit.key }))
    cancel(stopped.map((exit) => exit.id))
    return stopped
  }

  /** Page changed: end all exits now, no animation; `onEnd` gets them as usual. */
  const finishAll = () => {
    for (const [id, exit] of [...exits]) end(id, exit)
  }

  /** Ended rows the list may render again (dropped from the cache, or back). */
  const release = (ids: readonly string[]) => {
    const current = untrack(gone)
    if (!ids.some((id) => current.has(id))) return
    setGone((prev) => {
      const next = new Set(prev)
      ids.forEach((id) => next.delete(id))
      return next
    })
  }

  onCleanup(() => {
    for (const [id, exit] of exits) {
      clearTimeout(exit.timer)
      exit.animations.forEach((animation) => animation.cancel())
      ended.push({ id, key: exit.key })
    }
    exits.clear()
    returning.forEach((animation) => animation.cancel())
    returning.clear()
    flush()
  })

  return {
    leaving,
    /** Ended rows, not rendered until released. */
    gone,
    leave,
    cancel,
    stopAll,
    finishAll,
    release,
    isLeaving: (id: string) => exits.has(id),
    /** Leaving row's data (rendered after a refetch already dropped it). */
    heldRow: (id: string) => exits.get(id)?.row,
  }
}
