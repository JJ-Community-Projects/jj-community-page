import {
  type Component,
  createEffect,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import { LiveRing, livePop } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import type { CommunityStream } from './communityScheduleData.ts'
import { useCommunitySchedule } from './CommunityScheduleProvider.tsx'
import { useCommunityStreamState } from './useCommunityStreamState.ts'
import { CommunityChannelLine } from './CommunityChannelLine.tsx'
import { CommunityPicture } from './CommunityPicture.tsx'
import { CommunityStreamDialog } from './CommunityStreamDialog.tsx'
import { fitFontSize, fitsWidth } from './fitFontSize.ts'
import { createPointerParallax } from './pointerParallax.ts'

/**
 * Schedule tile of the week and day view: the tinted picture (colour on hover) fills the left half
 * as a square with the channel label in its top left corner; beside it on the right start time,
 * countdown and the title in as many lines as fit. The tile is no taller than the picture, so busy
 * days stay compact. Finished during the Jingle Jam: greyed out.
 */
export const CommunityStreamTile: Component<{ stream: CommunityStream }> = (
  props,
) => {
  const stream = () => props.stream
  const { formatTime, isDuringEvent, hasEnded } = useCommunitySchedule()
  const { tbd, label, isLive, wentLive, showCountdown, countdown } =
    useCommunityStreamState(stream)
  const finished = () => isDuringEvent() && hasEnded(stream())
  // "2d 19h" + "38m", "3h 04m" + "12s"
  const countdownHead = () => countdown().replace(/\s+\S+$/, '')
  const countdownTail = () => countdown().replace(/^.*\s/, '')
  const modal = createModalSignal()
  const parallax = createPointerParallax()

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
    // The picture follows the tile, not the label, so fitting can't loop
    const observer = new ResizeObserver(fit)
    if (pictureEl) observer.observe(pictureEl)
    void document.fonts?.ready.then(fit)
    onCleanup(() => observer.disconnect())
  })
  // Tiles are reused across weeks and days
  createEffect(
    on(() => [stream().channel, stream().title, isLive()], fit, {
      defer: true,
    }),
  )

  return (
    <>
      <button
        type="button"
        class={cn(
          'group rounded-tile shadow-tile @container relative flex w-full flex-col gap-1 overflow-hidden p-1.5 text-left',
          'hover:shadow-tile-hover transition-[filter,box-shadow,scale,opacity] duration-200 hover:brightness-105 active:scale-[0.98]',
          focusRing,
          // Finished during the Jingle Jam: greyed out and faded, still opens the details
          finished() && 'opacity-45 grayscale hover:opacity-70',
          dataFill,
        )}
        style={dataColors(stream().color)}
        aria-label={label()}
        onPointerMove={parallax.onPointerMove}
        onPointerLeave={parallax.onPointerLeave}
        onClick={modal.open}
      >
        <Show when={isLive()}>
          <LiveRing />
        </Show>
        <span class="flex items-stretch gap-1.5">
          <span
            ref={pictureEl}
            class="relative aspect-square w-1/2 shrink-0 rounded-lg bg-black/15"
          >
            <CommunityPicture
              src={stream().picture}
              color={stream().color}
              parallax
              class="rounded-lg"
            />
            <CommunityChannelLine
              ref={(el) => (channelEl = el)}
              stream={stream()}
              class="absolute top-0 left-0 max-w-full rounded-tl-lg rounded-br-md bg-black/55 px-[0.5em] py-[0.2em] text-[length:min(0.5625rem,6cqi)] leading-tight font-semibold text-white backdrop-blur-sm"
            />
          </span>
          {/* Beside the picture and no taller: start, countdown, then the title in the lines left */}
          <span class="relative min-w-0 flex-1">
            <span class="absolute inset-0 flex flex-col items-end gap-0.5 overflow-hidden text-right text-[length:min(0.625rem,7cqi)]">
              <span class="text-[1.2em] leading-tight font-bold whitespace-nowrap tabular-nums">
                {tbd() ? 'TBD' : formatTime(stream().start)}
              </span>
              <Show when={isLive()}>
                <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
              </Show>
              <Show when={!isLive() && showCountdown()}>
                {/* The last unit ("38m", "12s") only on wider tiles */}
                <span class="leading-tight font-semibold whitespace-nowrap tabular-nums opacity-80">
                  {countdownHead()}
                  <span class="hidden @[10rem]:inline"> {countdownTail()}</span>
                </span>
              </Show>
              <span
                ref={titleEl}
                class="mt-0.5 line-clamp-3 max-w-full text-[length:min(0.625rem,6.5cqi)] leading-tight font-bold [overflow-wrap:anywhere] uppercase"
              >
                {stream().title}
              </span>
            </span>
          </span>
        </span>
      </button>
      <CommunityStreamDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
