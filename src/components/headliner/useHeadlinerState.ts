import { DateTime } from 'luxon'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { useStreamState } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import { headlinerChannel } from './headlinerChannel.ts'

/** Yogs stream state for headliners: no end shown; TBD streams are never counted down, live or ended. */
export const useHeadlinerState = (stream: () => YogsStream) => {
  const { formatTime, toDateTime, now } = useYogsSchedule()
  const state = useStreamState(stream)
  const tbd = () => stream().timeTBD === true

  const isLive = () => !tbd() && state.isLive()
  /** Start time or "TBD". */
  const time = () => (tbd() ? 'TBD' : formatTime(stream().start))

  /** "Title, /channel, Tue 1 Dec, 18:00[, live now]"; TBD: London date + "time TBD". */
  const label = () => {
    const channel = headlinerChannel(stream())
    const date = tbd()
      ? DateTime.fromJSDate(stream().start, {
          zone: 'Europe/London',
        }).setLocale('en-US')
      : toDateTime(stream().start)
    return [
      stream().title,
      channel && `/${channel.handle}`,
      `${date.toFormat('EEE d MMM')}, ${tbd() ? 'time TBD' : formatTime(stream().start)}`,
      isLive() && 'live now',
    ]
      .filter(Boolean)
      .join(', ')
  }

  /** "2d 3h 04m", then "3h 04m 12s" on the day. */
  const tileCountdown = () => {
    const d = DateTime.fromJSDate(stream().start).diff(now())
    return d.as('day') >= 1
      ? d.toFormat("d'd' h'h' mm'm'")
      : d.toFormat("h'h' mm'm' ss's'")
  }

  return {
    tbd,
    tileCountdown,
    time,
    label,
    isLive,
    wentLive: () => !tbd() && state.wentLive(),
    showCountdown: () => !tbd() && state.showCountdown(),
    ended: () => !tbd() && state.ended(),
  }
}
