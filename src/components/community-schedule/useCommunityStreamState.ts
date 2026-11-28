import { createMemo } from 'solid-js'
import { DateTime } from 'luxon'
import type { CommunityStream } from './communityScheduleData.ts'
import { useCommunitySchedule } from './CommunityScheduleProvider.tsx'

/** Clock-based state of one community stream; TBD streams are never counted down, live or ended. */
export const useCommunityStreamState = (stream: () => CommunityStream) => {
  const { now, isRunning, formatRange } = useCommunitySchedule()
  const tbd = () => stream().tbd
  const start = () => DateTime.fromJSDate(stream().start)
  const end = () => DateTime.fromJSDate(stream().end)

  const isLive = () => !tbd() && start() < now() && end() > now()
  const showCountdown = () => !tbd() && start() > now()
  /** Ended while the schedule is running. */
  const ended = () => !tbd() && isRunning() && end() < now()

  // Per stream: a tile reused for another stream (week / day switch) arrives anew
  let arrivedFor: CommunityStream | undefined
  const liveOnArrival = createMemo<boolean | undefined>((prev) => {
    if (stream() !== arrivedFor) {
      arrivedFor = stream()
      prev = undefined
    }
    return prev ?? isLive()
  })
  /** Went live while the page was open (not on arrival). */
  const wentLive = () => isLive() && liveOnArrival() === false

  /** "10:30 – 14:00" or "TBD". */
  const time = () => (tbd() ? 'TBD' : formatRange(stream().start, stream().end))

  /** "2d 3h 04m", then "3h 04m 12s" on the day. */
  const countdown = () => {
    const d = start().diff(now())
    return d.as('day') >= 1
      ? d.toFormat("d'd' h'h' mm'm'")
      : d.toFormat("h'h' mm'm' ss's'")
  }

  /** "Title, /channel, Tue 1 Dec, 10:30 – 14:00[, live now]" */
  const label = () =>
    [
      stream().title,
      stream().channel && `/${stream().channel?.handle}`,
      `${start().toFormat('EEE d MMM')}, ${tbd() ? 'time TBD' : time()}`,
      isLive() && 'live now',
    ]
      .filter(Boolean)
      .join(', ')

  return {
    tbd,
    time,
    label,
    isLive,
    wentLive,
    showCountdown,
    ended,
    countdown,
  }
}
