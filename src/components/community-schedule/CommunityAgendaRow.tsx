import { type Component, Show } from 'solid-js'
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

/**
 * Compact row of the agenda view: a small round picture on the left; start time and countdown on the
 * first line, the title in up to two lines below, the channel last. About half as tall as the tile,
 * so a busy day column stays short. Finished during the Jingle Jam: greyed out.
 */
export const CommunityAgendaRow: Component<{ stream: CommunityStream }> = (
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

  return (
    <>
      <button
        type="button"
        class={cn(
          'group rounded-tile shadow-tile @container relative flex w-full items-start gap-1.5 overflow-hidden p-1.5 text-left',
          'hover:shadow-tile-hover transition-[filter,box-shadow,scale,opacity] duration-200 hover:brightness-105 active:scale-[0.98]',
          focusRing,
          // Finished during the Jingle Jam: greyed out and faded, still opens the details
          finished() && 'opacity-45 grayscale hover:opacity-70',
          dataFill,
        )}
        style={dataColors(stream().color)}
        aria-label={label()}
        onClick={modal.open}
      >
        <Show when={isLive()}>
          <LiveRing />
        </Show>
        <span class="relative size-[min(2.25rem,20cqi)] shrink-0 rounded-full bg-black/15">
          <CommunityPicture
            src={stream().picture}
            color={stream().color}
            class="rounded-full"
          />
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5 text-[length:min(0.5625rem,7cqi)] leading-tight">
          {/* Start left, countdown (or Live) right; wraps under the start when there is no room */}
          <span class="flex flex-wrap items-center justify-between gap-x-1.5">
            <span class="text-[1.2em] font-bold whitespace-nowrap tabular-nums">
              {tbd() ? 'TBD' : formatTime(stream().start)}
            </span>
            <Show when={isLive()}>
              <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
            </Show>
            <Show when={!isLive() && showCountdown()}>
              {/* The last unit ("38m", "12s") only on wider rows */}
              <span class="font-semibold whitespace-nowrap tabular-nums opacity-80">
                {countdownHead()}
                <span class="hidden @[11rem]:inline"> {countdownTail()}</span>
              </span>
            </Show>
          </span>
          <span class="line-clamp-2 font-bold [overflow-wrap:anywhere] uppercase">
            {stream().title}
          </span>
          <CommunityChannelLine
            stream={stream()}
            class="max-w-full font-semibold opacity-80"
          />
        </span>
      </button>
      <CommunityStreamDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
