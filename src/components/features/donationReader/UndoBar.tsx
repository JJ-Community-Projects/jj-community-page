import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  Show,
} from 'solid-js'
import { Transition } from 'solid-transition-group'
import { FaSolidRotateLeft, FaSolidXmark } from 'solid-icons/fa'
import { Button, IconButton } from '../../ui/Button'
import { TRACK_EASE, TRACK_MS } from './rowExit.ts'
import { UNDO_MS, type UndoSlot, undoMessage } from './undo.ts'

/** `--ease-out-strong` in global.css: the fade. */
const EASE_OUT_STRONG = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** Fade, as the dialog tokens: closes a little quicker than it opens. */
const ENTER_MS = 200
const EXIT_MS = 150
/** Track (rows below move): the row-exit timing, so a first mark's bar-in + row-out move as one. */
const TRACK_ENTER_MS = TRACK_MS
const TRACK_EXIT_MS = 200
/** Reduced motion: fade only. */
const FADE_MS = 150

type UndoBarProps = {
  /** null: the bar leaves. */
  slot: UndoSlot | null
  onUndo: () => void
  onDismiss: () => void
  /** Paused while hovered or focused. */
  onTimeout: () => void
  ref?: (el: HTMLDivElement) => void
}

/**
 * Grid track 0fr<->1fr with the fade, so rows below slide instead of jumping. Leaving bar is inert.
 * WAAPI: `finished` tells solid-transition-group when to remove it.
 */
function animate(el: Element, kind: 'enter' | 'exit', done: () => void) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const enter = kind === 'enter'
  const body =
    el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null
  if (!enter && el instanceof HTMLElement) el.inert = true
  // Leaving bar stays closed until removed
  const fill = enter ? ('none' as const) : ('forwards' as const)
  const animations = [
    (body ?? el).animate(
      { opacity: enter ? [0, 1] : [1, 0] },
      {
        easing: EASE_OUT_STRONG,
        duration: reduce ? FADE_MS : enter ? ENTER_MS : EXIT_MS,
        fill,
      },
    ),
  ]
  if (!reduce && body) {
    // Clip only while moving: at rest it would cut off the card's ring
    body.style.overflow = 'hidden'
    animations.push(
      el.animate(
        { gridTemplateRows: enter ? ['0fr', '1fr'] : ['1fr', '0fr'] },
        {
          easing: TRACK_EASE,
          duration: enter ? TRACK_ENTER_MS : TRACK_EXIT_MS,
          fill,
        },
      ),
    )
  }
  void Promise.all(animations.map((a) => a.finished))
    .catch(() => undefined)
    .finally(() => {
      if (body) body.style.overflow = ''
      done()
    })
}

/** UNDO_MS per slot; held while hovered or focused (WCAG 2.2.1), resumes with the time left. */
const Countdown: Component<{
  seq: number
  held: boolean
  onTimeout: () => void
}> = (props) => {
  let remaining = UNDO_MS
  let startedAt = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    remaining = Math.max(0, remaining - (Date.now() - startedAt))
  }
  const start = () => {
    if (timer !== undefined || props.held) return
    startedAt = Date.now()
    timer = setTimeout(() => {
      timer = undefined
      props.onTimeout()
    }, remaining)
  }
  createEffect(
    on(
      () => props.seq,
      () => {
        stop()
        remaining = UNDO_MS
        start()
      },
    ),
  )
  createEffect(
    on(
      () => props.held,
      (held) => (held ? stop() : start()),
      { defer: true },
    ),
  )
  onCleanup(() => clearTimeout(timer))
  return null
}

/**
 * Not a live region: the reader announces the mark itself, without donor data; never takes focus.
 * Spacing sits inside the animated part. A new slot swaps text only, no replayed entrance.
 */
export const UndoBar: Component<UndoBarProps> = (props) => {
  const [hovered, setHovered] = createSignal(false)
  const [focused, setFocused] = createSignal(false)
  return (
    <Transition
      onEnter={(el, done) => animate(el, 'enter', done)}
      onExit={(el, done) => animate(el, 'exit', done)}
    >
      <Show when={props.slot}>
        {(slot) => (
          <div
            ref={(el) => {
              setHovered(false)
              setFocused(false)
              props.ref?.(el)
            }}
            role="group"
            aria-label="Undo"
            class="grid"
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocusIn={() => setFocused(true)}
            onFocusOut={(event) => {
              const next = event.relatedTarget
              if (
                !(next instanceof Node) ||
                !event.currentTarget.contains(next)
              )
                setFocused(false)
            }}
          >
            {/* min-h-0: lets the track shrink below content height */}
            <div class="min-h-0">
              <Countdown
                seq={slot().seq}
                held={hovered() || focused()}
                onTimeout={props.onTimeout}
              />
              <div class="pb-3">
                <div class="rounded-group bg-tint ring-line-strong flex items-center gap-2 py-1.5 pr-1.5 pl-3 ring-1">
                  <p class="min-w-0 flex-1 text-sm break-words">
                    {undoMessage(slot())}
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-keyshortcuts="Control+Z Meta+Z"
                    onClick={() => props.onUndo()}
                  >
                    <FaSolidRotateLeft class="size-3" aria-hidden="true" />
                    Undo
                  </Button>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    aria-label="Dismiss"
                    onClick={() => props.onDismiss()}
                  >
                    <FaSolidXmark class="size-3.5" aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
            </div>
          </div>
        )}
      </Show>
    </Transition>
  )
}
