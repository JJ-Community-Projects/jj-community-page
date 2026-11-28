import { DateTime, Duration } from 'luxon'
import ical, { ICalAlarmType, type ICalCalendar } from 'ical-generator'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { headlinerChannel } from './headlinerChannel.ts'

// Headliner calendar events: the start only (their end is unknown), the stream's own channel as
// the link, and an id that stays unique when several headliners start at the same time.

const summary = (stream: YogsStream) =>
  `${stream.title} - Jingle Jam ${stream.start.getFullYear()}`

const details = (stream: YogsStream) =>
  [stream.subtitle, stream.description].filter(Boolean).join('\n\n')

/** Adds one stream as an event (start only, 15 min reminder). */
export const addHeadlinerEvent = (calendar: ICalCalendar, stream: YogsStream) => {
  const start = DateTime.fromJSDate(stream.start)
  const slug = stream.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  calendar.createEvent({
    id: `jjheadliner${start.year}_${start.month}_${start.day}_${start.hour}_${start.minute}_${slug}`,
    start,
    end: null,
    summary: summary(stream),
    description: details(stream) || undefined,
    url: headlinerChannel(stream)?.url ?? null,
    alarms: [
      {
        type: ICalAlarmType.display,
        triggerBefore: start.minus(Duration.fromObject({ minutes: 15 })),
      },
    ],
  })
}

/** An .ics file with these streams, downloaded right away. */
export const downloadHeadlinerIcs = (filename: string, streams: YogsStream[]) => {
  const calendar = ical({ name: 'Jingle Jam Headliners' })
  for (const stream of streams) addHeadlinerEvent(calendar, stream)
  const a = document.createElement('a')
  a.setAttribute('href', 'data:text/calendar;charset=utf8,' + encodeURIComponent(calendar.toString()))
  a.setAttribute('download', filename)
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

/** Google Calendar's "create event" link: start = end, as the end is unknown. */
export const headlinerGoogleCalendarUrl = (stream: YogsStream) => {
  const start = DateTime.fromJSDate(stream.start).toUTC().toFormat("yyyyLLdd'T'HHmmss'Z'")
  const text = [details(stream), headlinerChannel(stream)?.url].filter(Boolean).join('\n')
  return (
    'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    `&text=${encodeURIComponent(summary(stream))}` +
    `&dates=${start}/${start}` +
    `&details=${encodeURIComponent(text)}`
  )
}
