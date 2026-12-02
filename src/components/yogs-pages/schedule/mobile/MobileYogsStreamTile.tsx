import { type Component, Show } from 'solid-js'
import type { YogsStream } from '../../../../lib/orpc/private/yogs/contract.ts'
import { YogsScheduleDetailDialog } from '../YogsScheduleDetailDialog.tsx'
import { logSlotClick } from '../../../../lib/analytics.ts'
import { createModalSignal } from '../../../../lib/createModalSignal.ts'
import { useYogsSchedule } from '../provider/YogsScheduleProvider.tsx'
import {
  CreatorStack,
  livePop,
  StreamIcons,
  useStreamState,
} from '../YogsStreamParts.tsx'
import {
  cn,
  dataColors,
  dataFill,
  dataFillInverted,
  focusRing,
  tileSurface,
} from '../../../ui/cn'
import { hasCampaigns } from '../../../../lib/utils/withTiltifyCampaigns.ts'

/** Height of one row (`min-h-14`); MobileYogsSchedule reserves a day with it. */
export const MOBILE_ROW_REM = 3.5

interface MobileScheduleBodyProps {
  stream: YogsStream
}

/**
 * One row of the mobile day list, in the extension's slot layout: a time block in the stream colour
 * (start, LIVE while live, end), title and subtitle, then the countdown or VOD icons and the creators'
 * avatars on the right. Size-1 slots (relay start / finish) show their start only.
 */
export const MobileYogsStreamTile: Component<MobileScheduleBodyProps> = (
  props,
) => {
  const stream = () => props.stream
  const { formatTimeStacked: time } = useYogsSchedule()
  const { isLive, wentLive, showCountdown, ended, isTBA, shortCountdown, label } =
    useStreamState(stream)
  const modal = createModalSignal()

  const color = () => stream().color

  return (
    <>
      {/* A TBA row is disabled: no hover, no dialog */}
      <button
        type="button"
        disabled={isTBA()}
        class={cn(
          tileSurface,
          focusRing,
          'flex min-h-14 w-full overflow-hidden text-left transition-[box-shadow,opacity,scale] duration-200 focus-visible:outline-white',
          !isTBA() && 'hover:shadow-tile-hover active:scale-[0.98]',
          ended() && 'opacity-80',
        )}
        aria-label={label()}
        onClick={() => {
          if (isTBA()) return
          logSlotClick(stream())
          modal.open()
        }}
      >
        <span
          class={cn(
            'flex w-14 shrink-0 flex-col items-center justify-center gap-0.5 px-1 py-2 text-center leading-tight tabular-nums whitespace-pre',
            dataFill,
          )}
          style={dataColors(color())}
        >
          <span class="text-xs font-bold">{time(stream().start)}</span>
          {/* Inverted colours so the label stands out inside the block */}
          <Show when={isLive()}>
            {/* On a wrapper, so the pop doesn't replace the pulse */}
            <span class={cn('inline-flex', wentLive() && livePop)}>
              <span
                class={cn(
                  'text-xxs animate-pulse rounded-full px-1.5 font-bold tracking-wide uppercase motion-reduce:animate-none',
                  dataFillInverted,
                )}
              >
                Live
              </span>
            </span>
          </Show>
          <Show when={stream().size > 1}>
            <span class="text-xxs opacity-90">{time(stream().end)}</span>
          </Show>
        </span>
        <span class="flex min-w-0 flex-1 flex-col justify-center px-3 py-2">
          <span
            class={cn(
              'text-sm leading-tight font-bold uppercase',
              stream().subtitle ? 'truncate' : 'line-clamp-2',
            )}
          >
            {stream().title}
          </span>
          <Show when={stream().subtitle}>
            <span class="text-fg-muted truncate text-xs uppercase">
              {stream().subtitle}
            </span>
          </Show>
        </span>
        <span class="text-fg-muted flex shrink-0 flex-col items-end justify-center gap-1 py-2 pr-2">
          {/* Countdown before the start, VOD icons after; the Tiltify logo either way */}
          <Show
            when={
              showCountdown() ||
              hasCampaigns(stream()) ||
              !!stream().vods?.length
            }
          >
            <span class="flex items-center gap-1.5">
              <Show when={showCountdown()}>
                <span class="text-xxs font-medium tabular-nums">
                  {shortCountdown()}
                </span>
              </Show>
              <StreamIcons stream={stream()} vods={!showCountdown()} />
            </span>
          </Show>
          <Show when={stream().creators?.length}>
            <CreatorStack creators={stream().creators!} compact />
          </Show>
        </span>
      </button>
      <Show when={!isTBA()}>
        <YogsScheduleDetailDialog stream={props.stream} modalSignal={modal} />
      </Show>
    </>
  )
}
