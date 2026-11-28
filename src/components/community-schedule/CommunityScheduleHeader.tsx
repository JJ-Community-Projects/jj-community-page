import { type Component, createEffect, For, Show } from 'solid-js'
import {
  FaSolidChevronLeft,
  FaSolidChevronRight,
  FaSolidRotateLeft,
} from 'solid-icons/fa'
import { IconButton } from '../ui/Button'
import { cn, focusRing, tileSurface } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import {
  type CommunityView,
  useCommunitySchedule,
} from './CommunityScheduleProvider.tsx'

/**
 * Title, Week / Week 2 / Day switch (desktop), the week or day arrows and, in the day view, a strip of all
 * days. Sticky on mobile, like the headliner's mobile header.
 */
export const CommunityScheduleHeader: Component = () => {
  const { view, isDesktop, zoneName } = useCommunitySchedule()
  return (
    <div class="sticky top-2 z-10 flex flex-col gap-2 lg:static">
      <div class="flex flex-wrap items-stretch gap-2">
        <div
          class={cn(
            tileSurface,
            'font-babas flex h-10 min-w-0 flex-1 items-center justify-between gap-2 px-3 text-lg leading-none tracking-wider',
          )}
        >
          <p class="truncate">Community Schedule</p>
          {/* The viewer's timezone, which all times are shown in (as in the headliner's mobile header) */}
          <p
            class="flex shrink-0 flex-col items-end"
            title="Times are shown in this timezone"
          >
            <span class="text-fg-muted text-xxs">Timezone</span>
            <span>{zoneName()}</span>
          </p>
        </div>
        <Show when={isDesktop()}>
          <ViewSwitch />
        </Show>
        <Show when={view() !== 'day'} fallback={<DayNav />}>
          <WeekNav />
        </Show>
      </div>
      {/* The week and agenda views have their own day columns */}
      <Show when={view() === 'day'}>
        <DayStrip />
      </Show>
    </div>
  )
}

const views: { value: CommunityView; label: string }[] = [
  { value: 'week', label: 'Week' },
  { value: 'agenda', label: 'Week 2' },
  { value: 'day', label: 'Day' },
]

const ViewSwitch: Component = () => {
  const { view, setView } = useCommunitySchedule()
  return (
    <div
      class={cn(tileSurface, 'flex h-10 items-center gap-1 p-1')}
      role="group"
      aria-label="Layout"
    >
      <For each={views}>
        {(option) => (
          <button
            type="button"
            class={cn(
              'h-full w-14 rounded-[calc(var(--radius-tile)-0.25rem)] text-xs font-semibold transition-colors',
              focusRing,
              view() === option.value
                ? 'bg-accent text-white'
                : 'text-fg hover:bg-tint',
            )}
            aria-pressed={view() === option.value}
            onClick={() => setView(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  )
}

// One height for the title bar and every control in the row; the week and day nav share one width,
// so the row doesn't move when the view switches
const navBox = 'flex h-10 items-center justify-between gap-1 px-1'
const navWidth = 'w-full sm:w-60'

const WeekNav: Component = () => {
  const { weekIndex, weeks, nextWeek, prevWeek } = useCommunitySchedule()
  return (
    <div class={cn(tileSurface, navBox, navWidth)}>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Previous week"
        disabled={weeks.length < 2}
        onClick={prevWeek}
      >
        <FaSolidChevronLeft />
      </IconButton>
      <span class="text-xs font-semibold whitespace-nowrap tabular-nums">
        Week {weekIndex() + 1}/{weeks.length}
      </span>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Next week"
        disabled={weeks.length < 2}
        onClick={nextWeek}
      >
        <FaSolidChevronRight />
      </IconButton>
    </div>
  )
}

const DayNav: Component = () => {
  const {
    day,
    nextDay,
    prevDay,
    isToday,
    isRunning,
    todayIndex,
    dayIndex,
    goToToday,
    now,
  } = useCommunitySchedule()
  const awayFromToday = () => todayIndex() >= 0 && todayIndex() !== dayIndex()
  const liveNow = () =>
    day().streams.some(
      (s) =>
        !s.tbd &&
        s.start.getTime() < now().toMillis() &&
        s.end.getTime() > now().toMillis(),
    )
  return (
    <div class={cn(tileSurface, navBox, navWidth)}>
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Previous day"
        onClick={prevDay}
      >
        <FaSolidChevronLeft />
      </IconButton>
      <div
        class="flex flex-col items-center gap-0.5"
        aria-live="polite"
        aria-current={isToday(day()) ? 'date' : undefined}
      >
        <p class="font-babas flex items-center gap-1.5 text-base leading-none tracking-wider">
          {day().date.toFormat("EEE',' MMM d")}
          <Show when={isToday(day())}>
            <span class="bg-accent size-1.5 rounded-full" aria-hidden="true" />
            <span class="sr-only">(today)</span>
          </Show>
        </p>
        <Show when={isRunning() && (liveNow() || awayFromToday())}>
          <div class="flex items-center gap-1">
            <Show when={liveNow()}>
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
      <IconButton
        variant="ghost"
        size="sm"
        aria-label="Next day"
        onClick={nextDay}
      >
        <FaSolidChevronRight />
      </IconButton>
    </div>
  )
}

/** Every day as a small button in its colour (day view only); the selected day stands out. */
const DayStrip: Component = () => {
  const { days, dayIndex, selectDay, isToday } = useCommunitySchedule()
  const selected = (i: number) => i === dayIndex()
  // Narrow screens scroll the strip: keep the selected day in sight
  let strip: HTMLDivElement | undefined
  createEffect(() => {
    const button = strip?.children[dayIndex()] as HTMLElement | undefined
    if (!strip || !button || strip.scrollWidth <= strip.clientWidth) return
    strip.scrollTo({
      left: button.offsetLeft - (strip.clientWidth - button.offsetWidth) / 2,
      behavior: 'smooth',
    })
  })
  return (
    <div
      ref={strip}
      class="relative -mx-1 flex [scrollbar-width:none] gap-1 overflow-x-auto px-1 pb-1"
      role="group"
      aria-label="Days"
    >
      <For each={days}>
        {(day, i) => (
          <button
            type="button"
            class={cn(
              'flex min-w-11 flex-1 flex-col items-center rounded-lg border-b-4 px-1 py-1 leading-none transition-colors',
              focusRing,
              selected(i())
                ? 'text-fg dark:bg-surface-strong bg-white'
                : 'bg-white/10 text-white hover:bg-white/20',
            )}
            style={{ 'border-color': day.color }}
            aria-pressed={selected(i())}
            aria-label={`${day.date.toFormat('EEEE d MMMM')}, ${day.streams.length} streams`}
            onClick={() => selectDay(i())}
          >
            <span class="text-[0.5625rem] font-semibold uppercase opacity-80">
              {day.date.toFormat('EEE')}
            </span>
            <span class="font-babas flex items-center gap-0.5 text-sm tracking-wider">
              {day.date.toFormat('d')}
              <Show when={isToday(day)}>
                <span
                  class="bg-accent size-1.5 rounded-full"
                  aria-hidden="true"
                />
              </Show>
            </span>
          </button>
        )}
      </For>
    </div>
  )
}
