import { batch, createSignal, onCleanup, untrack } from 'solid-js'
import type { QueryKey } from '@tanstack/solid-query'

// The exit of donation rows that leave the list on screen (marked read in the unread-only view, an
// edit that no longer matches the filter). The row fades while its grid track collapses, so the
// rows below close the gap together with the fade instead of jumping up after it. The row stays in
// the cache until its exit ends; then the reader drops it.
//
// WAAPI rather than CSS classes: the end is awaited (`finished`) to drop the row, an exit that is
// called back (the mutation failed) reverses from wherever it is, and reduced motion is read when
// the exit starts. The fade is compositor-only (opacity, transform); the collapse animates
// `grid-template-rows` on the leaving rows alone, nothing re-renders per frame.

/** `--ease-out-strong` in global.css: things that leave ease out. */
const EASE_OUT_STRONG = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** As `--animate-fade-out`: the row has faded before the gap has fully closed. */
const FADE_MS = 150
/** As the accordion tokens: the gap closes in one short move, with the fade. */
const COLLAPSE_MS = 200
/** An exit whose animation never finishes (hidden tab, detached element) ends this much later. */
const FALLBACK_MS = 150

type Exit<T> = {
  row: T
  /** The list it leaves. */
  key: QueryKey
  el: HTMLElement | null
  animations: Animation[]
  timer?: ReturnType<typeof setTimeout>
}

export type EndedExit = { id: string; key: QueryKey }

/** The row's content box (the `li`'s only child): it fades and is clipped while the track shrinks. */
const bodyOf = (el: HTMLElement) =>
  el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null

function animateOut(el: HTMLElement, reduce: boolean): Animation[] {
  const body = bodyOf(el)
  if (!body) return []
  // Lets the track shrink below the content's height and clips the content meanwhile (only now:
  // at rest it would clip the card's ring)
  body.style.overflow = 'hidden'
  body.style.minHeight = '0'
  body.style.transformOrigin = 'top'
  const timing = { easing: EASE_OUT_STRONG, fill: 'forwards' as const }
  // Reduced motion: a plain quick fade, no movement (the rows below move up when it's removed)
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
 * Row exits of one list. `leave` starts them (focus must already be off the rows), `onEnd` gets
 * the rows whose exit ended, to drop them from the cache. Ended rows are `gone`: the list skips
 * them until the cache no longer has them (`release`). Call once per panel; it cleans up after
 * itself (unfinished exits end at once, so the cache doesn't keep their rows).
 */
export function createRowExits<T>(options: {
  /** The rendered `li` of a row, or null. */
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
    // The list no longer renders it: the held end state can go
    exit.animations.forEach((animation) => animation.cancel())
    // Exits that end together (Mark all read) leave the cache in one go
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
      // The guarantee: `finished` never comes in a hidden tab or for a detached element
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

  /** Calls exits back (the change failed): the rows play back in from where they are. */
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

  /**
   * Calls every running exit back (another view: the rows may belong there) and returns them, so
   * the caller can drop them from the list they were leaving.
   */
  const stopAll = (): EndedExit[] => {
    const stopped = [...exits].map(([id, exit]) => ({ id, key: exit.key }))
    cancel(stopped.map((exit) => exit.id))
    return stopped
  }

  /**
   * Ends every running exit now (another page of the same list: the rows still leave, they just
   * don't animate any more). `onEnd` gets them as usual.
   */
  const finishAll = () => {
    for (const [id, exit] of [...exits]) end(id, exit)
  }

  /** Ended rows the list may render again (the cache dropped them, or they are back). */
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
    /** Rows in their exit (reactive). */
    leaving,
    /** Rows whose exit ended, not rendered until released (reactive). */
    gone,
    leave,
    cancel,
    stopAll,
    finishAll,
    release,
    isLeaving: (id: string) => exits.has(id),
    /** The row data of a leaving row (rendered while a refetch has already dropped it). */
    heldRow: (id: string) => exits.get(id)?.row,
  }
}
