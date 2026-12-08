import { type Component, createSignal, Show } from 'solid-js'
import { LiveRing, livePop } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../lib/analytics.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import { HeadlinerChannelLine } from './HeadlinerChannelLine.tsx'
import { HeadlinerDetailDialog } from './HeadlinerDetailDialog.tsx'
import { useHeadlinerState } from './useHeadlinerState.ts'
import { createPointerParallax } from './pointerParallax.ts'

/**
 * Mobile headliner row: the tinted picture (colour on hover) as a square on the left, beside it
 * the channel, the title and the start time, left-aligned. Start time only — headliner ends and
 * durations aren't known, so no countdown either.
 */
export const HeadlinerMobileTile: Component<{ stream: YogsStream }> = (
  props,
) => {
  const stream = () => props.stream
  const { time, label, isLive, wentLive, ended } = useHeadlinerState(stream)
  const modal = createModalSignal()
  const parallax = createPointerParallax()
  // A broken picture leaves the background
  const [failed, setFailed] = createSignal(false)
  const picture = () => {
    const creator = stream().creators?.[0]
    return failed() ? undefined : (creator?.imageUrl ?? creator?.thumbnailUrl)
  }

  return (
    <>
      <button
        type="button"
        class={cn(
          'group rounded-tile shadow-tile relative flex w-full items-center gap-2.5 overflow-hidden p-1.5 pr-3 text-left',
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
        <span class="relative size-16 shrink-0 overflow-hidden rounded-lg bg-black/15">
          <Show when={picture()}>
            {(src) => (
              <>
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
              </>
            )}
          </Show>
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <HeadlinerChannelLine
            stream={stream()}
            class="max-w-full text-xs leading-tight font-semibold opacity-85"
          />
          {/* A fallback title is only the creator's name, already in the channel line */}
          <Show when={!stream().untitled}>
            <span class="line-clamp-2 text-sm leading-tight font-bold [overflow-wrap:anywhere] uppercase">
              {stream().title}
            </span>
          </Show>
          <span class="flex items-center gap-1.5">
            <span class="text-sm leading-tight font-bold tabular-nums">
              {time()}
            </span>
            <Show when={isLive()}>
              <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
            </Show>
          </span>
        </span>
      </button>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
