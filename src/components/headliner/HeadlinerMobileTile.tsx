import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import {
  CountdownChip,
  LiveRing,
  livePop,
} from '../yogs-pages/schedule/YogsStreamParts.tsx'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../lib/analytics.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import { HeadlinerChannelLine } from './HeadlinerChannelLine.tsx'
import { HeadlinerDetailDialog } from './HeadlinerDetailDialog.tsx'
import { useHeadlinerState } from './useHeadlinerState.ts'
import { fitFontSize, fitsWidth } from './fitFontSize.ts'

/** Mobile headliner card: tinted picture with start and countdown, title, channel line. */
export const HeadlinerMobileTile: Component<{ stream: YogsStream }> = (
  props,
) => {
  const stream = () => props.stream
  const { time, label, isLive, wentLive, showCountdown, ended, tileCountdown } =
    useHeadlinerState(stream)
  const modal = createModalSignal()
  // A broken picture leaves the stream colour
  const [failed, setFailed] = createSignal(false)
  const picture = () => {
    const creator = stream().creators?.[0]
    return failed() ? undefined : (creator?.imageUrl ?? creator?.thumbnailUrl)
  }

  let cardEl: HTMLButtonElement | undefined
  let channelEl: HTMLSpanElement | undefined
  const fit = () => {
    if (channelEl?.isConnected) fitFontSize(channelEl, fitsWidth)
  }
  onMount(() => {
    // The width follows the grid, not the font, so fitting can't loop
    const observer = new ResizeObserver(fit)
    if (cardEl) observer.observe(cardEl)
    void document.fonts?.ready.then(fit)
    onCleanup(() => observer.disconnect())
  })
  // Cards are reused across days
  createEffect(on(() => stream().creators, fit, { defer: true }))

  return (
    <>
      <button
        ref={cardEl}
        type="button"
        class={cn(
          'group rounded-tile shadow-tile @container relative flex size-full flex-col gap-1 overflow-hidden p-1.5 text-left',
          'hover:shadow-tile-hover transition-[filter,box-shadow,scale] duration-200 active:scale-[0.98]',
          focusRing,
          ended() && 'opacity-80',
          dataFill,
        )}
        style={dataColors(stream().color)}
        aria-label={label()}
        onClick={() => {
          logSlotClick(stream())
          modal.open()
        }}
      >
        <Show when={isLive()}>
          <LiveRing />
        </Show>
        <span class="flex items-start gap-1.5">
          <span class="relative size-16 shrink-0 overflow-hidden rounded-lg bg-black/15">
            <Show when={picture()}>
              {(src) => (
                <>
                  <img
                    src={src()}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="absolute inset-0 size-full object-cover grayscale transition-[filter] duration-300 group-hover:grayscale-0 group-focus-visible:grayscale-0 group-active:grayscale-0 motion-reduce:transition-none"
                    onError={() => setFailed(true)}
                  />
                  {/* Stream-colour tint (hue only) */}
                  <span
                    class="absolute inset-0 bg-(--tint) opacity-45 mix-blend-color transition-opacity duration-300 group-hover:opacity-0 group-focus-visible:opacity-0 group-active:opacity-0 motion-reduce:transition-none"
                    style={{ '--tint': stream().color }}
                    aria-hidden="true"
                  />
                </>
              )}
            </Show>
          </span>
          {/* Shrinks on narrow cards (cqi) so the countdown fits */}
          <span class="flex min-w-0 flex-1 flex-col items-end gap-1 text-[length:min(0.75rem,7cqi)]">
            <CountdownChip
              color={stream().color}
              class="px-[0.5em] py-0.5 text-[1.25em] leading-tight font-bold"
            >
              {time()}
            </CountdownChip>
            <Show when={isLive()}>
              <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
            </Show>
            <Show when={!isLive() && showCountdown()}>
              <CountdownChip color={stream().color} class="px-[0.5em] py-0.5">
                {tileCountdown()}
              </CountdownChip>
            </Show>
          </span>
        </span>
        <Show when={!stream().untitled}>
          <span class="text-sm leading-tight font-bold text-balance break-words uppercase">
            {stream().title}
          </span>
        </Show>
        <HeadlinerChannelLine
          ref={(el) => (channelEl = el)}
          stream={stream()}
          nowrap
          class="mt-auto max-w-full text-xs leading-tight font-semibold uppercase opacity-90"
        />
      </button>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
