import { DateTime } from 'luxon'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { useStreamState } from '../yogs-pages/schedule/YogsStreamParts.tsx'
import { headlinerChannel } from './headlinerChannel.ts'

/**
 * The Yogs stream state for a headliner. Headliners have no known end, so no time range is ever named;
 * one whose time isn't announced (`timeTBD`) shows "TBD" and is never counted down, live or ended.
 */
export const useHeadlinerState = (stream: () => YogsStream) => {
  const { formatTime, toDateTime } = useYogsSchedule()
  const state = useStreamState(stream)
  const tbd = () => stream().timeTBD === true

  const isLive = () => !tbd() && state.isLive()
  /** The start time, or "TBD" (formatTime: the viewer's 12/24-hour convention). */
  const time = () => (tbd() ? 'TBD' : formatTime(stream().start))

  /**
   * "Title, /channel, Tue 1 Dec, 18:00[, live now]" or "…, Wed 2 Dec, time TBD". A TBD start is a
   * placeholder late in its day, so its date is the listed (London) day, not the viewer's.
   */
  const label = () => {
    const channel = headlinerChannel(stream())
    const date = tbd()
      ? DateTime.fromJSDate(stream().start, { zone: 'Europe/London' }).setLocale('en-US')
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

  return {
    tbd,
    time,
    label,
    isLive,
    wentLive: () => !tbd() && state.wentLive(),
    showCountdown: () => !tbd() && state.showCountdown(),
    ended: () => !tbd() && state.ended(),
    countdown: state.countdown,
    shortCountdown: state.shortCountdown,
  }
}
