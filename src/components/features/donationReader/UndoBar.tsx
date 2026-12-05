import { type Component, createEffect, createSignal, on, onCleanup, Show } from 'solid-js'
import { Transition } from 'solid-transition-group'
import { FaSolidRotateLeft, FaSolidXmark } from 'solid-icons/fa'
import { Button, IconButton } from '../../ui/Button'
import { UNDO_MS, type UndoSlot, undoMessage } from './undo.ts'

/** `--ease-out-strong` in global.css: things that enter or leave ease out. */
const EASE_OUT_STRONG = 'cubic-bezier(0.23, 1, 0.32, 1)'
/** Like the accordion and dialog tokens: opens in 200 ms, closes a little quicker. */
const ENTER_MS = 200
const EXIT_MS = 150
/** Reduced motion: a quick fade, no height change. */
const FADE_MS = 150

type UndoBarProps = {
  /** null: the bar leaves. */
  slot: UndoSlot | null
  onUndo: () => void
  onDismiss: () => void
  /** The bar's time is up (10 s, paused while hovered or focused). */
  onTimeout: () => void
  ref?: (el: HTMLDivElement) => void
}

/**
 * The bar opens its own height (its grid track, 0fr to 1fr) while it fades in, so the rows below
 * slide down with it instead of jumping; it closes the same way. Reduced motion: a quick fade, no
 * height animation. The leaving bar is inert, so it takes no clicks or focus on its way out.
 * WAAPI: `finished` tells solid-transition-group when to remove it.
 */
function animate(el: Element, kind: 'enter' | 'exit', done: () => void) {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const enter = kind === 'enter'
  const body = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null
  if (!enter && el instanceof HTMLElement) el.inert = true
  const timing = {
    easing: EASE_OUT_STRONG,
    duration: reduce ? FADE_MS : enter ? ENTER_MS : EXIT_MS,
    // The leaving bar stays closed until it is removed
    fill: enter ? ('none' as const) : ('forwards' as const),
  }
  const animations = [(body ?? el).animate({ opacity: enter ? [0, 1] : [1, 0] }, timing)]
  if (!reduce && body) {
    // Clipped only while the track moves: at rest it would cut off the card's ring
    body.style.overflow = 'hidden'
    animations.push(
      el.animate({ gridTemplateRows: enter ? ['0fr', '1fr'] : ['1fr', '0fr'] }, timing),
    )
  }
  void Promise.all(animations.map((a) => a.finished))
    .catch(() => undefined)
    .finally(() => {
      if (body) body.style.overflow = ''
      done()
    })
}

/**
 * The bar's countdown: UNDO_MS from when its slot was offered, restarted for a new slot, held
 * while the pointer is over it or focus is in it (WCAG 2.2.1) and resumed with the time it had
 * left.
 */
const Countdown: Component<{ seq: number; held: boolean; onTimeout: () => void }> = (props) => {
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
  createEffect(on(() => props.held, (held) => (held ? stop() : start()), { defer: true }))
  onCleanup(() => clearTimeout(timer))
  return null
}

/**
 * The undo bar above the list's first row. Not a live region: the reader announces the mark
 * itself, without donor data, and the bar never takes focus when it appears. Its spacing to the
 * rows sits inside the part that opens and closes, so nothing below jumps. A new slot only swaps
 * the text (and restarts the countdown); the bar doesn't replay its entrance.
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
              if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocused(false)
            }}
          >
            {/* The track's only child: min-h-0 lets it shrink below its content while it moves */}
            <div class="min-h-0">
              <Countdown
                seq={slot().seq}
                held={hovered() || focused()}
                onTimeout={props.onTimeout}
              />
              <div class="pb-3">
                <div class="rounded-group bg-tint ring-line-strong flex items-center gap-2 py-1.5 pr-1.5 pl-3 ring-1">
                  <p class="min-w-0 flex-1 text-sm break-words">{undoMessage(slot())}</p>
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
