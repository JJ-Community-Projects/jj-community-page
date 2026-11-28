import { type Component, Show } from 'solid-js'
import {
  CountdownChip,
  CreatorStack,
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

/**
 * One headliner in its day column: start time, title, channel, avatars and countdown, in the stream's
 * colour. Its height is the stream's share of the day (tile size); opens the stream's details.
 */
export const HeadlinerTile: Component<{ stream: YogsStream }> = (props) => {
  const stream = () => props.stream
  const { time, label, isLive, wentLive, showCountdown, ended, countdown } =
    useHeadlinerState(stream)
  const modal = createModalSignal()

  return (
    <>
      {/* A Yogs tile cell (its padding is the gap), sized by the stream's share of the day */}
      <div class="yogs-tile-cell flex min-h-0" style={{ flex: `${stream().size} 1 0` }}>
        <button
          type="button"
          class={cn(
            'rounded-tile relative flex size-full flex-col overflow-hidden px-[calc(var(--yogs-rem)*0.625)] py-[calc(var(--yogs-rem)*0.5)] text-left shadow-tile @container',
            'transition-[filter,box-shadow,scale] duration-200 hover:shadow-tile-hover hover:brightness-105 active:scale-[0.98]',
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
          <span class="flex items-center justify-between gap-1 text-[length:calc(var(--yogs-rem)*0.75)]">
            <CountdownChip color={stream().color} class="py-[calc(var(--yogs-rem)*0.125)]">
              {time()}
            </CountdownChip>
            <Show when={isLive()}>
              <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
            </Show>
          </span>
          <span class="my-auto flex flex-col items-center gap-0.5 py-1 text-center">
            <span class="line-clamp-3 text-[length:calc(var(--yogs-rem)*0.875)] leading-tight font-bold break-words uppercase">
              {stream().title}
            </span>
            {/* The channel, as the graphic's labels (the subtitle is in the dialog) */}
            <HeadlinerChannelLine
              stream={stream()}
              class="max-w-full text-[length:calc(var(--yogs-rem)*0.625)] leading-tight font-semibold uppercase opacity-90"
            />
          </span>
          <span class="flex items-end justify-between gap-1">
            <Show when={stream().creators?.length} fallback={<span />}>
              <CreatorStack creators={stream().creators!} max={4} class="yogs-avatars" />
            </Show>
            <Show when={showCountdown()}>
              <CountdownChip
                color={stream().color}
                class="py-[calc(var(--yogs-rem)*0.125)] text-[length:calc(var(--yogs-rem)*0.625)]"
              >
                {countdown()}
              </CountdownChip>
            </Show>
          </span>
        </button>
      </div>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
