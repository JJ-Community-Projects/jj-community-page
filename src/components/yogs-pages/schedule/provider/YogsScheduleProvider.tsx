import { createContext, createMemo, createSignal, onMount, type ParentComponent, useContext, } from 'solid-js'
import type { YogsCreator, YogsSchedule, YogsScheduleDay } from '../../../../lib/orpc/private/yogs/contract.ts'
import { DateTime } from 'luxon'
import { useNextJJEndDate } from '../../../../lib/utils/jjDates.ts'
import { createModalSignal } from '../../../../lib/createModalSignal.ts'
import { useNow } from '../../../../lib/utils/useNow.ts'
import { rangeFromData } from '../../../../lib/utils/rangeFromData.ts'
import type { SwitchTransition } from '../crossfade.ts'

export type ScheduleZone = 'local' | 'london'
const ZONE_KEY = 'yogs-timezone'

const useYogsScheduleHook = (
  schedule: YogsSchedule,
  _creators: YogsCreator[],
  timezoneSetting: boolean,
) => {
  const [weekIndex, setWeekIndex] = createSignal<number>(0)
  const [dayIndex, setDayIndex] = createSignal<number>(0)
  const end = useNextJJEndDate()
  const week = () => schedule.weeks[weekIndex()]
  const days = () => schedule.weeks.map((week) => week.days).flat()
  const day = () => days()[dayIndex()]
  const numberOfWeeks = () => schedule.weeks.length
  const numberOfDays = () =>
    schedule.weeks.reduce((acc, week) => acc + week.days.length, 0)
  // Registered by the week grid / mobile day list to animate a switch
  let weekTransition: SwitchTransition | undefined
  let dayTransition: SwitchTransition | undefined
  const setWeekTransition = (t?: SwitchTransition) => (weekTransition = t)
  const setDayTransition = (t?: SwitchTransition) => (dayTransition = t)
  const moveWeek = (update: () => void) =>
    weekTransition ? weekTransition(update) : update()
  const moveDay = (update: () => void) =>
    dayTransition ? dayTransition(update) : update()
  const nextWeek = () =>
    moveWeek(() => setWeekIndex((prev) => (prev + 1) % numberOfWeeks()))
  const prevWeek = () =>
    moveWeek(() =>
      setWeekIndex((prev) => (prev - 1 + numberOfWeeks()) % numberOfWeeks()),
    )
  const nextDay = () =>
    moveDay(() => setDayIndex((prev) => (prev + 1) % numberOfDays()))
  const prevDay = () =>
    moveDay(() =>
      setDayIndex((prev) => (prev - 1 + numberOfDays()) % numberOfDays()),
    )

  const firstDay = DateTime.fromJSDate(days()[0].start, {
    zone: 'Europe/London',
  })
  const lastDay = end()
  const now = DateTime.now().setZone('Europe/London')

  const isNowBetween = now >= firstDay && now <= lastDay

  const jjEnd = useNextJJEndDate()

  onMount(() => {
    if (!isNowBetween) {
      return
    }

    const now = DateTime.now().setZone('Europe/London')
    const startWeek2 = DateTime.fromISO(now.year + '-12-08T01:00:00.000Z')
    const end = jjEnd()

    if (now >= startWeek2 && now <= end) {
      setWeekIndex(1)
    }

    for (let i = 0; i < numberOfDays(); i++) {
      const day = days()[i]
      const date = DateTime.fromJSDate(day.start)
      if (date.hasSame(now, 'day')) {
        setDayIndex(i)
        break
      }
    }
  })

  const times = () => {
    return schedule.times
  }

  const streams = () => schedule.streams

  const creators = (): YogsCreator[] => {
    const map: { [key: string]: YogsCreator } = {}
    for (const stream of streams()) {
      if (stream.creators) {
        for (const creator of stream.creators) {
          if (!map[creator.id]) {
            map[creator.id] = creator
          }
        }
      }
    }
    return Object.values(map)
  }

  const getCreatorStreams = (id: string) => {
    return streams().filter((stream) =>
      stream.creators?.some((creator) => creator.id === id),
    )
  }

  // The server render and the first client render (hydration) must produce the same markup, so
  // times are shown in London time with a fixed locale and nothing depends on the clock until the
  // island is mounted; then dates switch to the chosen timezone and countdowns / live state start.
  const [mounted, setMounted] = createSignal(false)
  const [zone, setZoneSignal] = createSignal<ScheduleZone>('local')
  onMount(() => {
    if (timezoneSetting) {
      try {
        if (localStorage.getItem(ZONE_KEY) === 'london') setZoneSignal('london')
      } catch {}
    }
    setMounted(true)
    const today = todayIndex()
    if (today >= 0) {
      setDayIndex(today)
      const week = schedule.weeks.findIndex((w) => w.days.includes(days()[today]))
      if (week >= 0) setWeekIndex(week)
    }
  })
  const setZone = (next: ScheduleZone) => {
    setZoneSignal(next)
    try {
      if (next === 'london') localStorage.setItem(ZONE_KEY, 'london')
      else localStorage.removeItem(ZONE_KEY)
    } catch {}
  }
  const zoneName = () => (zone() === 'london' ? 'Europe/London' : 'local')
  const toDateTime = (date: Date) =>
    mounted()
      ? DateTime.fromJSDate(date, { zone: zoneName() })
      : DateTime.fromJSDate(date, { zone: 'Europe/London' }).setLocale('en-US')
  /** A time of day in the viewer's 12/24-hour convention; 24-hour until mounted (hydration). */
  const formatTime = (date: Date) =>
    (mounted() ? toDateTime(date) : toDateTime(date).setLocale('en-GB'))
      .toLocaleString(DateTime.TIME_SIMPLE)
      .replace(/ /g, ' ') // some browsers put a no-break space before "PM", which stops it wrapping
  /** formatTime for narrow cells: the day period ("8:00 PM", "오후 8:00") gets its own line (needs preserved newlines). */
  const formatTimeStacked = (date: Date) =>
    formatTime(date).replace(/^(\D+?)\s*(\d.*)$/, '$1\n$2').replace(/^(.*\d)\s*(\D+)$/, '$1\n$2')

  // One clock for the grid; the states below stay false until mounted, like everything clock-based
  const clock = useNow()
  const scheduleStart = Math.min(...schedule.streams.map((s) => s.start.getTime()))
  const scheduleEnd = Math.max(...schedule.streams.map((s) => s.end.getTime()))
  /** The current time in London ("Yogs time"), the schedule's own timezone; blank until mounted. */
  const yogsTime = () =>
    mounted() ? clock().setZone('Europe/London').toLocaleString(DateTime.TIME_SIMPLE) : '--:--'
  /** Between the schedule's first start and last end (so never on archive pages). */
  const isRunning = () =>
    mounted() &&
    clock().toMillis() >= scheduleStart &&
    clock().toMillis() <= scheduleEnd
  /** When a day's streams start (the day's own start is midnight London). */
  const dayStart = (index: number) => {
    const d = days()[index]
    return rangeFromData(d.streams)?.start ?? d.start
  }
  /**
   * Index of today's day while the schedule is running, else -1: the day whose streams are on now,
   * between days the one starting today. Far east of London a day's streams run past midnight, so
   * the start date alone would point at the next day while this one is still live.
   */
  const todayIndex = createMemo(() => {
    if (!isRunning()) return -1
    const t = clock().toMillis()
    const live = days().findIndex((d) => {
      const range = rangeFromData(d.streams)
      return !!range && range.start.getTime() <= t && t < range.end.getTime()
    })
    if (live >= 0) return live
    const today = clock().setZone(zoneName())
    return days().findIndex((_, i) => toDateTime(dayStart(i)).hasSame(today, 'day'))
  })
  const isToday = (day: YogsScheduleDay) => todayIndex() >= 0 && days()[todayIndex()] === day
  /** Far east of London a day's later streams start on the next date: that date, else undefined. */
  const nextDate = (day: YogsScheduleDay) => {
    const starts = day.streams.map((s) => s.start.getTime())
    if (!starts.length) return undefined
    const first = toDateTime(new Date(Math.min(...starts)))
    const last = toDateTime(new Date(Math.max(...starts)))
    return last.hasSame(first, 'day') ? undefined : last
  }
  const goToToday = () => {
    const i = todayIndex()
    if (i < 0 || i === dayIndex()) return
    moveDay(() => setDayIndex(i))
  }

  const filterModalSignal = createModalSignal()
  const exportModalSignal = createModalSignal()
  return {
    mounted,
    zone,
    setZone,
    toDateTime,
    formatTime,
    formatTimeStacked,
    now: clock,
    yogsTime,
    isRunning,
    isToday,
    nextDate,
    schedule,
    streams,
    creators,
    week,
    day,
    days,
    dayIndex,
    todayIndex,
    goToToday,
    nextWeek,
    prevWeek,
    weekIndex,
    setWeekTransition,
    setDayTransition,
    numberOfWeeks,
    nextDay,
    prevDay,
    times,
    getCreatorStreams,
    filterModalSignal,
    exportModalSignal
  }
}

interface YogsScheduleProps {
  schedule: YogsSchedule
  creators: YogsCreator[]
  timezoneSetting?: boolean
}

const YogsScheduleContext =
  createContext<ReturnType<typeof useYogsScheduleHook>>()

export const YogsScheduleProvider: ParentComponent<YogsScheduleProps> = (
  props,
) => {
  const hook = useYogsScheduleHook(
    props.schedule,
    props.creators,
    props.timezoneSetting ?? false,
  )
  return (
    <YogsScheduleContext.Provider value={hook}>
      {props.children}
    </YogsScheduleContext.Provider>
  )
}
export const useYogsSchedule = () => useContext(YogsScheduleContext)!
