import { onCleanup, onMount } from 'solid-js'

/**
 * How close (fraction of the viewport height) the grid's top has to be to the viewport's top when
 * a scroll ends for the page to snap to it. CSS `scroll-snap-type: proximity` has no setting for
 * this, and browsers snap from much further away (Chrome: a third of the viewport).
 */
const SNAP_RATIO = 0.1

/** Below this, the grid is already in place: also stops the snap's own scrollend snapping again. */
const SETTLED_PX = 1

const SCROLL_IDLE_MS = 120

let users = 0
let removeListener: (() => void) | undefined

/**
 * Desktop: when a scroll ends with the week grid's top near the viewport's top, the page scrolls
 * the rest of the way, so the whole week is in view. One listener for all schedules on the page.
 */
export function useGridSnap() {
  onMount(() => {
    if (users++ === 0) removeListener = listen()
  })
  onCleanup(() => {
    if (--users === 0) {
      removeListener?.()
      removeListener = undefined
    }
  })
}

function listen() {
  // EventTarget: `in` narrows a Window without scrollend to never
  const target: EventTarget = window
  if ('onscrollend' in window) {
    window.addEventListener('scrollend', snap)
    return () => window.removeEventListener('scrollend', snap)
  }
  // Safari before scrollend: a pause in scroll events
  let timer: ReturnType<typeof setTimeout> | undefined
  const onScroll = () => {
    clearTimeout(timer)
    timer = setTimeout(snap, SCROLL_IDLE_MS)
  }
  target.addEventListener('scroll', onScroll, { passive: true })
  return () => {
    clearTimeout(timer)
    target.removeEventListener('scroll', onScroll)
  }
}

function snap() {
  if (!matchMedia('(min-width: 901px)').matches || document.fullscreenElement) return
  let offset: number | undefined
  for (const grid of document.querySelectorAll<HTMLElement>('.desktop-schedule .yogs-grid')) {
    if (grid.hasAttribute('data-fullscreen') || grid.getClientRects().length === 0) continue
    const top = grid.getBoundingClientRect().top
    if (offset === undefined || Math.abs(top) < Math.abs(offset)) offset = top
  }
  if (offset === undefined) return
  const distance = Math.abs(offset)
  if (distance <= SETTLED_PX || distance > window.innerHeight * SNAP_RATIO) return
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: window.scrollY + offset, behavior: reduce ? 'auto' : 'smooth' })
}
