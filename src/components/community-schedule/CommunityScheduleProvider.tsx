import {
  createContext,
  createSignal,
  onCleanup,
  type ParentComponent,
  useContext,
} from 'solid-js'
import { DateTime } from 'luxon'
import { useNow } from '../../lib/utils/useNow.ts'
import type { SwitchTransition } from '../yogs-pages/schedule/crossfade.ts'
import {
  type CommunityDay,
  type CommunityStream,
  toWeeks,
} from './communityScheduleData.ts'

/** Week: day columns of tiles; agenda: the same columns as compact rows; day: one day as a grid. */
export type CommunityView = 'week' | 'agenda' | 'day'

/** Today's day, else the next day with streams, else the first. */
const initialDayIndex = (days: CommunityDay[]) => {
  const today = DateTime.local().toFormat('yyyy-MM-dd')
  const index = days.findIndex((d) => d.key >= today)
  return index < 0 ? 0 : index
}

/**
 * State of the experimental community schedule: days in the viewer's timezone, weeks of seven,
 * the selected view / week / day and one clock. Client-only (the page renders it with client:only).
 */
const useCommunityScheduleHook = (days: CommunityDay[]) => {
  const weeks = toWeeks(days)
  const [chosenView, setView] = createSignal<CommunityView>('week')
  // The week and agenda columns need the width: below lg the day view is the only one
  const desktopQuery = window.matchMedia('(min-width: 64rem)')
  const [isDesktop, setIsDesktop] = createSignal(desktopQuery.matches)
  const onQueryChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
  desktopQuery.addEventListener('change', onQueryChange)
  onCleanup(() => desktopQuery.removeEventListener('change', onQueryChange))
  const view = (): CommunityView => (isDesktop() ? chosenView() : 'day')
  const [dayIndex, setDayIndex] = createSignal(initialDayIndex(days))
  const [weekIndex, setWeekIndex] = createSignal(Math.floor(dayIndex() / 7))
  const day = () => days[dayIndex()]
  const week = () => weeks[weekIndex()]

  // Registered by the grids to animate a switch
  let weekTransition: SwitchTransition | undefined
  let dayTransition: SwitchTransition | undefined
  const setWeekTransition = (t?: SwitchTransition) => (weekTransition = t)
  const setDayTransition = (t?: SwitchTransition) => (dayTransition = t)
  const moveWeek = (update: () => void) =>
    weekTransition ? weekTransition(update) : update()
  const moveDay = (update: () => void) =>
    dayTransition ? dayTransition(update) : update()

  /** Selects a day; its week follows, so switching views keeps the place. */
  const selectDay = (index: number) => {
    if (index === dayIndex()) return
    const update = () => {
      setDayIndex(index)
      setWeekIndex(Math.floor(index / 7))
    }
    if (view() === 'day') moveDay(update)
    else if (Math.floor(index / 7) !== weekIndex()) moveWeek(update)
    else update()
  }
  const selectWeek = (index: number) => {
    if (index === weekIndex()) return
    moveWeek(() => {
      setWeekIndex(index)
      // The selected day moves along: today if it is in that week, else the week's first day
      const t = todayIndex()
      setDayIndex(Math.floor(t / 7) === index ? t : index * 7)
    })
  }
  const nextDay = () => selectDay((dayIndex() + 1) % days.length)
  const prevDay = () => selectDay((dayIndex() - 1 + days.length) % days.length)
  const nextWeek = () => selectWeek((weekIndex() + 1) % weeks.length)
  const prevWeek = () =>
    selectWeek((weekIndex() - 1 + weeks.length) % weeks.length)

  const now = useNow()
  const first = days[0]?.streams[0]?.start.getTime() ?? 0
  const last = Math.max(
    0,
    ...days.flatMap((d) => d.streams.map((s) => s.end.getTime())),
  )
  /** Between the schedule's first start and last end. */
  const isRunning = () => now().toMillis() >= first && now().toMillis() <= last
  // The Jingle Jam days, 1–14 December (London), of the schedule's year
  const year = days[0]?.date.year ?? DateTime.local().year
  const eventStart = DateTime.fromObject(
    { year, month: 12, day: 1 },
    { zone: 'Europe/London' },
  ).toMillis()
  const eventEnd = DateTime.fromObject(
    { year, month: 12, day: 15 },
    { zone: 'Europe/London' },
  ).toMillis()
  /** During the Jingle Jam: finished streams go to the end of their day and look disabled. */
  const isDuringEvent = () =>
    now().toMillis() >= eventStart && now().toMillis() < eventEnd
  /** The stream is over (TBD streams never are). */
  const hasEnded = (stream: CommunityStream) =>
    !stream.tbd && stream.end.getTime() < now().toMillis()
  /** A day's streams; during the event the finished ones last (each part keeps start order). */
  const orderedStreams = (day: CommunityDay) =>
    isDuringEvent()
      ? [
          ...day.streams.filter((s) => !hasEnded(s)),
          ...day.streams.filter(hasEnded),
        ]
      : day.streams
  const todayKey = () => now().toLocal().toFormat('yyyy-MM-dd')
  /** The day is today while the schedule is running. */
  const isToday = (d: CommunityDay) => isRunning() && d.key === todayKey()
  const todayIndex = () => days.findIndex(isToday)
  const goToToday = () => {
    const i = todayIndex()
    if (i >= 0) selectDay(i)
  }

  /** A time of day in the viewer's 12/24-hour convention. */
  const formatTime = (date: Date) =>
    DateTime.fromJSDate(date)
      .toLocaleString(DateTime.TIME_SIMPLE)
      .replace(/ /g, ' ') // a no-break space before "PM" would stop it wrapping
  /** "10:30 – 14:00" */
  const formatRange = (start: Date, end: Date) =>
    `${formatTime(start)} – ${formatTime(end)}`
  const zoneName = () => DateTime.local().offsetNameShort ?? ''

  return {
    days,
    weeks,
    view,
    setView,
    isDesktop,
    day,
    dayIndex,
    week,
    weekIndex,
    selectDay,
    selectWeek,
    nextDay,
    prevDay,
    nextWeek,
    prevWeek,
    setWeekTransition,
    setDayTransition,
    now,
    isRunning,
    isDuringEvent,
    hasEnded,
    orderedStreams,
    isToday,
    todayIndex,
    goToToday,
    formatTime,
    formatRange,
    zoneName,
  }
}

const CommunityScheduleContext =
  createContext<ReturnType<typeof useCommunityScheduleHook>>()

export const CommunityScheduleProvider: ParentComponent<{
  days: CommunityDay[]
}> = (props) => {
  // The days are fixed for the provider's life (the root remounts it on new data)
  const hook = useCommunityScheduleHook(props.days)
  return (
    <CommunityScheduleContext.Provider value={hook}>
      {props.children}
    </CommunityScheduleContext.Provider>
  )
}

export const useCommunitySchedule = () => useContext(CommunityScheduleContext)!
