import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import { LiveRing, livePop } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../lib/analytics.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import { HeadlinerChannelLine } from './HeadlinerChannelLine.tsx'
import { HeadlinerDetailDialog } from './HeadlinerDetailDialog.tsx'
import { useHeadlinerState } from './useHeadlinerState.ts'
import { fitFontSize, fitsWidth } from './fitFontSize.ts'
import { createPointerParallax } from './pointerParallax.ts'

/**
 * Mobile headliner row (the experimental community schedule's tile, as a full-width list row): the
 * tinted picture (colour on hover) as a square on the left with the channel label in its top left
 * corner; on the right start time, countdown and the title in as many lines as fit beside the
 * picture. The row is no taller than the picture.
 */
export const HeadlinerMobileTile: Component<{ stream: YogsStream }> = (
  props,
) => {
  const stream = () => props.stream
  const { time, label, isLive, wentLive, showCountdown, ended, tileCountdown } =
    useHeadlinerState(stream)
  // "2d 3h" + "04m", "3h 04m" + "12s"
  const countdownHead = () => tileCountdown().replace(/\s+\S+$/, '')
  const countdownTail = () => tileCountdown().replace(/^.*\s/, '')
  const modal = createModalSignal()
  const parallax = createPointerParallax()
  // A broken picture leaves the background
  const [failed, setFailed] = createSignal(false)
  const picture = () => {
    const creator = stream().creators?.[0]
    return failed() ? undefined : (creator?.imageUrl ?? creator?.thumbnailUrl)
  }

  let pictureEl: HTMLSpanElement | undefined
  let channelEl: HTMLSpanElement | undefined
  let titleEl: HTMLSpanElement | undefined
  const fit = () => {
    // Shrinks the label towards 6.5px, then the handle truncates (no wrapping on the small picture)
    const handle = channelEl?.lastElementChild as HTMLElement | null
    if (channelEl?.isConnected && handle) {
      fitFontSize(channelEl, () => fitsWidth(handle), 6.5)
    }
    // As many title lines as fit beside the picture (below start and countdown)
    const column = titleEl?.parentElement
    if (titleEl?.isConnected && column) {
      const lineHeight = parseFloat(getComputedStyle(titleEl).lineHeight)
      const room = column.clientHeight - titleEl.offsetTop
      titleEl.style.webkitLineClamp = String(
        Math.max(1, Math.floor(room / lineHeight)),
      )
    }
  }
  onMount(() => {
    // The picture follows the row, not the label, so fitting can't loop
    const observer = new ResizeObserver(fit)
    if (pictureEl) observer.observe(pictureEl)
    void document.fonts?.ready.then(fit)
    onCleanup(() => observer.disconnect())
  })
  // Rows are reused across days
  createEffect(
    on(
      () => [stream().creators, stream().title, stream().untitled, isLive()],
      fit,
      { defer: true },
    ),
  )

  return (
    <>
      <button
        type="button"
        class={cn(
          'group rounded-tile shadow-tile @container relative flex w-full flex-col gap-1 overflow-hidden p-1.5 text-left',
          'hover:shadow-tile-hover transition-[filter,box-shadow,scale] duration-200 hover:brightness-105 active:scale-[0.98]',
          focusRing,
          ended() && 'opacity-80',
          dataFill,
        )}
        style={dataColors(stream().color)}
        aria-label={label()}
        onPointerMove={parallax.onPointerMove}
        onPointerLeave={parallax.onPointerLeave}
        onClick={() => {
          logSlotClick(stream())
          modal.open()
        }}
      >
        <Show when={isLive()}>
          <LiveRing />
        </Show>
        <span class="flex items-stretch gap-1.5">
          <span
            ref={pictureEl}
            class="relative size-20 shrink-0 rounded-lg bg-black/15"
          >
            <Show when={picture()}>
              {(src) => (
                // Clips the parallax; the channel label sits outside it
                <span class="absolute inset-0 overflow-hidden rounded-lg">
                  {/* Parallax: the 5% zoom leaves 2.5% a side for the 2% shift */}
                  <img
                    src={src()}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="absolute inset-0 size-full object-cover grayscale transition-[filter,transform] duration-300 ease-out [--ps:1] group-hover:grayscale-0 group-focus-visible:grayscale-0 group-active:grayscale-0 motion-safe:group-hover:[--ps:1.05] motion-reduce:transition-none"
                    style={{
                      transform:
                        'translate(calc(var(--px, 0) * -2%), calc(var(--py, 0) * -2%)) scale(var(--ps))',
                    }}
                    onError={() => setFailed(true)}
                  />
                  {/* Stream-colour tint (hue only), off on hover / focus */}
                  <span
                    class="absolute inset-0 bg-(--tint) opacity-45 mix-blend-color transition-opacity duration-300 group-hover:opacity-0 group-focus-visible:opacity-0 group-active:opacity-0 motion-reduce:transition-none"
                    style={{ '--tint': stream().color }}
                    aria-hidden="true"
                  />
                </span>
              )}
            </Show>
            <HeadlinerChannelLine
              ref={(el) => (channelEl = el)}
              stream={stream()}
              class="absolute top-0 left-0 max-w-full rounded-tl-lg rounded-br-md bg-black/55 px-[0.5em] py-[0.2em] text-[length:min(0.5625rem,6cqi)] leading-tight font-semibold text-white backdrop-blur-sm"
            />
          </span>
          {/* Beside the picture and no taller: start, countdown, then the title in the lines left */}
          <span class="relative min-w-0 flex-1">
            <span class="absolute inset-0 flex flex-col items-end gap-0.5 overflow-hidden text-right text-[length:min(0.625rem,7cqi)]">
              <span class="text-[1.2em] leading-tight font-bold whitespace-nowrap tabular-nums">
                {time()}
              </span>
              <Show when={isLive()}>
                <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
              </Show>
              <Show when={!isLive() && showCountdown()}>
                {/* The last unit ("04m", "12s") only on wider rows */}
                <span class="leading-tight font-semibold whitespace-nowrap tabular-nums opacity-80">
                  {countdownHead()}
                  <span class="hidden @[10rem]:inline"> {countdownTail()}</span>
                </span>
              </Show>
              {/* Picture rows hide a fallback title (the creator's name) */}
              <Show when={!stream().untitled}>
                <span
                  ref={titleEl}
                  class="mt-0.5 line-clamp-3 max-w-full text-[length:min(0.625rem,6.5cqi)] leading-tight font-bold [overflow-wrap:anywhere] uppercase"
                >
                  {stream().title}
                </span>
              </Show>
            </span>
          </span>
        </span>
      </button>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
