import { type Component, For, Index, Show } from 'solid-js'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { YogsFallingCircles } from '../yogs-pages/schedule/YogsFallingCircles.tsx'
import type { YogsScheduleDay } from '../../lib/orpc/private/yogs/contract.ts'
import { rangeFromData } from '../../lib/utils/rangeFromData.ts'
import { cn, tileSurface } from '../ui/cn'
import { HeadlinerHeader } from './HeadlinerHeader.tsx'
import { HeadlinerTile } from './HeadlinerTile.tsx'

/** Rows of the Yogs grid with four 3-hour slots (header, days, 4 × 3), so both are the same size. */
const ROWS = 14
const BODY_UNITS = 12

/**
 * The Yogs schedule's panel and sizes (yogs-grid): 22 units wide, ROWS units high.
 * Seven equal day columns instead of a time column and 3-unit days; streams split a day's height
 * by tile size (the card heights of the official graphic).
 */
export const HeadlinerGrid: Component = () => {
  const { days } = useYogsSchedule()
  return (
    <div class="yogs-grid flex flex-col" style={{ '--yogs-rows': ROWS }}>
      <YogsFallingCircles />
      <HeadlinerHeader />
      <div class="grid grid-cols-7" style={{ height: `calc(var(--yogs-unit) * ${BODY_UNITS + 1})` }}>
        <Index each={days()}>{(day) => <DayColumn day={day()} />}</Index>
      </div>
    </div>
  )
}

/** A day column: the Yogs day header cell, then its streams sharing the column by tile size. */
const DayColumn: Component<{ day: YogsScheduleDay }> = (props) => {
  const { toDateTime, isToday } = useYogsSchedule()
  const start = () => rangeFromData(props.day.streams)?.start ?? props.day.start
  const today = () => isToday(start())
  return (
    <section class="flex min-h-0 min-w-0 flex-col" aria-label={toDateTime(start()).toFormat('EEEE d MMMM')}>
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
            <span class="bg-accent size-[calc(var(--yogs-rem)*0.375)] shrink-0 rounded-full" aria-hidden="true" />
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
