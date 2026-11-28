import { type Component, For, Show } from 'solid-js'
import {
  FaRegularCalendar,
  FaSolidChevronLeft,
  FaSolidChevronRight,
  FaSolidRotateLeft,
} from 'solid-icons/fa'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import {
  createCrossfade,
  useSwitchTransition,
} from '../yogs-pages/schedule/crossfade.ts'
import { rangeFromData } from '../../lib/utils/rangeFromData.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { Button, IconButton } from '../ui/Button'
import { cn, focusRing, tileSurface } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import { HeadlinerCalendarDialog } from './HeadlinerCalendarDialog.tsx'
import { HeadlinerMobileTile } from './HeadlinerMobileTile.tsx'

const cardGrid = 'grid grid-cols-2 content-start gap-2 [grid-area:1/1]'

/** Mobile headliner schedule: sticky header with day switch, Export, one day's cards. */
export const HeadlinerMobileSchedule: Component = () => {
  const exportModal = createModalSignal()
  return (
    <div class="mx-auto flex w-full max-w-2xl flex-col gap-3">
      <Header />
      <Button
        variant="canvas"
        class="w-full"
        aria-haspopup="dialog"
        onClick={exportModal.open}
      >
        <FaRegularCalendar class="size-4" />
        Export
      </Button>
      <DayList />
      <HeadlinerCalendarDialog modalSignal={exportModal} />
    </div>
  )
}

const Header: Component = () => {
  const { schedule, day, toDateTime, isToday, mounted, now } = useYogsSchedule()
  const start = () => rangeFromData(day().streams)?.start ?? day().start
  const week = () => schedule.weeks.findIndex((w) => w.days.includes(day())) + 1
  const liveNow = () =>
    mounted() &&
    day().streams.some(
      (s) =>
        !s.timeTBD &&
        s.start.getTime() < now().toMillis() &&
        s.end.getTime() > now().toMillis(),
    )

  return (
    <div
      class={cn(tileSurface, 'sticky top-2 z-10 flex flex-col gap-1 px-2 py-2')}
    >
      <div class="font-babas flex items-center justify-between gap-2 px-1 leading-none tracking-wider">
        <p class="text-lg">
          {schedule.title}{' '}
          <span class="whitespace-nowrap">· Week {week()}</span>
        </p>
        <p
          class="flex shrink-0 flex-col items-end"
          title="Times are shown in this timezone"
        >
          <span class="text-fg-muted text-xxs">Timezone</span>
          <span>{toDateTime(start()).offsetNameShort}</span>
        </p>
      </div>
      <DayRow
        date={toDateTime(start()).toFormat("EEE',' MMM d")}
        today={isToday(start())}
        live={liveNow()}
      />
    </div>
  )
}

const DayRow: Component<{ date: string; today: boolean; live: boolean }> = (
  props,
) => {
  const { nextDay, prevDay, isRunning, todayIndex, dayIndex, goToToday } =
    useYogsSchedule()
  const awayFromToday = () => todayIndex() >= 0 && todayIndex() !== dayIndex()
  return (
    <div class="flex items-center justify-between gap-2">
      <IconButton variant="ghost" aria-label="Previous day" onClick={prevDay}>
        <FaSolidChevronLeft />
      </IconButton>
      <div
        class="flex flex-col items-center gap-0.5"
        aria-live="polite"
        aria-current={props.today ? 'date' : undefined}
      >
        <p class="font-babas flex items-center gap-1.5 text-xl leading-none tracking-wider">
          {props.date}
          <Show when={props.today}>
            <span class="bg-accent size-1.5 rounded-full" aria-hidden="true" />
            <span class="sr-only">(today)</span>
          </Show>
        </p>
        {/* Always there while running, so the sticky header keeps its height */}
        <Show when={isRunning()}>
          <div class="flex h-5 items-center">
            <Show when={props.live}>
              <LiveBadge label="Live now" />
            </Show>
            <Show when={awayFromToday()}>
              <button
                type="button"
                class={cn(
                  'bg-accent text-xxs hover:bg-accent-600 inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold tracking-wide text-white uppercase',
                  focusRing,
                )}
                onClick={goToToday}
              >
                <FaSolidRotateLeft class="size-2.5" aria-hidden="true" />
                Back to today
              </button>
            </Show>
          </div>
        </Show>
      </div>
      <IconButton variant="ghost" aria-label="Next day" onClick={nextDay}>
        <FaSolidChevronRight />
      </IconButton>
    </div>
  )
}

/** One day's cards; the day switch crossfades them. */
const DayList: Component = () => {
  const { day, days, setDayTransition } = useYogsSchedule()
  let list: HTMLDivElement | undefined
  useSwitchTransition(
    setDayTransition,
    createCrossfade(() => list),
  )

  // All days stacked invisibly in one cell keep the tallest day's height (no jump on switch)
  return (
    <div class="relative grid">
      <For each={days()}>
        {(other) => (
          <div class={cn(cardGrid, 'invisible')} aria-hidden="true" inert>
            <For each={other.streams}>
              {(stream) => <HeadlinerMobileTile stream={stream} />}
            </For>
          </div>
        )}
      </For>
      <div ref={list} class={cardGrid}>
        <For each={day().streams}>
          {(stream) => <HeadlinerMobileTile stream={stream} />}
        </For>
      </div>
    </div>
  )
}
