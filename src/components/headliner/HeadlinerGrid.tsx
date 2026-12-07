import { type Component, For, Index, Show } from 'solid-js'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { YogsFallingCircles } from '../yogs-pages/schedule/YogsFallingCircles.tsx'
import type { YogsScheduleDay } from '../../lib/orpc/private/yogs/contract.ts'
import { rangeFromData } from '../../lib/utils/rangeFromData.ts'
import { cn, tileSurface } from '../ui/cn'
import { HeadlinerHeader } from './HeadlinerHeader.tsx'
import { HeadlinerTile } from './HeadlinerTile.tsx'

/** The rows of a Yogs grid with four 3-hour slots, so both are the same size. */
const ROWS = 14
const BODY_UNITS = 12

/** The Yogs grid with seven equal day columns; streams split a day's height by tile size. */
export const HeadlinerGrid: Component = () => {
  const { week } = useYogsSchedule()
  return (
    <div class="yogs-grid flex flex-col" style={{ '--yogs-rows': ROWS }}>
      <YogsFallingCircles />
      <HeadlinerHeader />
      <div
        class="grid grid-cols-7"
        style={{ height: `calc(var(--yogs-unit) * ${BODY_UNITS + 1})` }}
      >
        <Index each={week().days}>{(day) => <DayColumn day={day()} />}</Index>
      </div>
    </div>
  )
}

const DayColumn: Component<{ day: YogsScheduleDay }> = (props) => {
  const { toDateTime, isToday } = useYogsSchedule()
  const start = () => rangeFromData(props.day.streams)?.start ?? props.day.start
  const today = () => isToday(props.day)
  return (
    <section
      class="flex min-h-0 min-w-0 flex-col"
      aria-label={toDateTime(start()).toFormat('EEEE d MMMM')}
    >
      <div class="yogs-cell day @container">
        <div
          class={cn(
            tileSurface,
            'font-babas flex size-full items-center justify-center gap-[calc(var(--yogs-rem)*0.375)]',
            today() && 'ring-accent ring-[length:calc(var(--yogs-rem)*0.125)]',
          )}
          aria-current={today() ? 'date' : undefined}
        >
          <p class="text-[length:clamp(1rem,13cqi,var(--yogs-rem)*1.625)] leading-none tracking-wider">
            {toDateTime(start()).toFormat("EEE',' MMM d")}
          </p>
          <Show when={today()}>
            <span
              class="bg-accent size-[calc(var(--yogs-rem)*0.375)] shrink-0 rounded-full"
              aria-hidden="true"
            />
            <span class="sr-only">(today)</span>
          </Show>
        </div>
      </div>
      <div class="flex min-h-0 flex-1 flex-col">
        <For each={props.day.streams}>
          {(stream) => <HeadlinerTile stream={stream} />}
        </For>
      </div>
    </section>
  )
}
