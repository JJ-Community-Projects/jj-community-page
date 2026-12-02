import { type Component, Index, Show } from 'solid-js'
import { YogsStreamTile } from './YogsStreamTile.tsx'
import type { YogsScheduleDay as Day } from '../../../lib/orpc/private/yogs/contract.ts'
import { rangeFromData } from '../../../lib/utils/rangeFromData.ts'
import { useYogsSchedule } from './provider/YogsScheduleProvider.tsx'
import { cn, tileSurface } from '../../ui/cn'

interface YogsScheduleDayProps {
  day: Day
}

export const YogsScheduleDay: Component<YogsScheduleDayProps> = (props) => {
  return (
    <div class="day-container flex flex-col">
      <ScheduleDayHeader day={props.day} />
      <Index each={props.day.streams}>
        {(stream, i) => (
          <YogsStreamTile
            stream={stream()}
            prev={i > 0 ? props.day.streams[i - 1] : undefined}
          />
        )}
      </Index>
    </div>
  )
}

interface ScheduleDayHeaderProps {
  day: Day
}

const ScheduleDayHeader: Component<ScheduleDayHeaderProps> = (props) => {
  const { toDateTime, isToday, nextDate } = useYogsSchedule()

  const start = () => rangeFromData(props.day.streams)?.start ?? props.day.start
  const today = () => isToday(props.day)

  return (
    <div class="yogs-cell day @container">
      <div
        class={cn(
          tileSurface,
          'flex size-full items-center justify-center gap-[calc(var(--yogs-rem)*0.375)]',
          today() && 'ring-accent ring-[length:calc(var(--yogs-rem)*0.125)]',
        )}
        aria-current={today() ? 'date' : undefined}
      >
        <div class="flex flex-col items-center gap-[calc(var(--yogs-rem)*0.125)]">
          {/* In parts for the week switch (slotMorph.ts) */}
          <p class="text-[length:clamp(1rem,13cqi,var(--yogs-rem)*1.625)] leading-none tracking-wider">
            <span data-date-part="weekday">{toDateTime(start()).toFormat("EEE','")}</span>{' '}
            <span data-date-part="month">{toDateTime(start()).toFormat('MMM')}</span>{' '}
            <span data-date-part="day">{toDateTime(start()).toFormat('d')}</span>
          </p>
          <Show when={nextDate(props.day)}>
            {(next) => (
              <p class="text-fg-muted text-[length:clamp(0.625rem,8cqi,var(--yogs-rem))] leading-none tracking-wider">
                to {next().toFormat("EEE',' MMM d")}
              </p>
            )}
          </Show>
        </div>
      </div>
    </div>
  )
}
