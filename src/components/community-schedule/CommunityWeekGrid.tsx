import { type Component, createMemo, For, Index, Show } from 'solid-js'
import {
  createCrossfade,
  useSwitchTransition,
} from '../yogs-pages/schedule/crossfade.ts'
import { cn, focusRing, tileSurface } from '../ui/cn'
import type { CommunityDay } from './communityScheduleData.ts'
import { useCommunitySchedule } from './CommunityScheduleProvider.tsx'
import { CommunityStreamTile } from './CommunityStreamTile.tsx'
import { CommunityAgendaRow } from './CommunityAgendaRow.tsx'

const WEEK = Array.from({ length: 7 })

/**
 * Seven day columns of compact tiles in start order (during the Jingle Jam finished streams last).
 * Columns grow with their streams (no shared height), so a busy day is simply longer. A short last
 * week keeps its seven column widths. `rows`: the agenda view, with agenda rows instead of tiles.
 */
export const CommunityWeekGrid: Component<{ rows?: boolean }> = (props) => {
  const { week, setWeekTransition } = useCommunitySchedule()
  let grid: HTMLDivElement | undefined
  useSwitchTransition(
    setWeekTransition,
    createCrossfade(() => grid),
  )
  return (
    <div class="relative">
      <div ref={grid} class="grid grid-cols-7 items-start gap-2">
        <Index each={WEEK}>
          {(_, i) => (
            <Show when={week()[i]}>
              {(day) => <DayColumn day={day()} rows={props.rows} />}
            </Show>
          )}
        </Index>
      </div>
    </div>
  )
}

const DayColumn: Component<{ day: CommunityDay; rows?: boolean }> = (props) => {
  const { isToday, days, selectDay, setView, orderedStreams } =
    useCommunitySchedule()
  const today = () => isToday(props.day)
  // The clock ticks every second: a new list only when a stream moves (when it ends)
  const streams = createMemo(() => orderedStreams(props.day), undefined, {
    equals: (a, b) => a.length === b.length && a.every((s, i) => s === b[i]),
  })
  const count = () => props.day.streams.length
  return (
    <section
      class="flex min-w-0 flex-col gap-2"
      aria-label={props.day.date.toFormat('EEEE d MMMM')}
    >
      {/* Opens the day in the day view */}
      <button
        type="button"
        class={cn(
          tileSurface,
          'flex items-center justify-center px-1 py-2 transition-[filter] hover:brightness-95',
          focusRing,
          today() && 'ring-accent ring-2',
        )}
        aria-current={today() ? 'date' : undefined}
        title="Show this day"
        onClick={() => {
          selectDay(days.indexOf(props.day))
          setView('day')
        }}
      >
        <span class="font-babas flex items-center gap-1.5 text-sm leading-none tracking-wider">
          {props.day.date.toFormat("EEE',' MMM d")}
          <Show when={today()}>
            <span
              class="bg-accent size-1.5 shrink-0 rounded-full"
              aria-hidden="true"
            />
            <span class="sr-only">(today)</span>
          </Show>
        </span>
      </button>
      <Show
        when={count() > 0}
        fallback={<p class="text-xxs text-center text-white/60">No streams</p>}
      >
        <div class={cn('flex flex-col', props.rows ? 'gap-1.5' : 'gap-2')}>
          <For each={streams()}>
            {(stream) =>
              props.rows ? (
                <CommunityAgendaRow stream={stream} />
              ) : (
                <CommunityStreamTile stream={stream} />
              )
            }
          </For>
        </div>
      </Show>
    </section>
  )
}
