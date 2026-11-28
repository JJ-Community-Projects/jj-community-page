import { DateTime, Duration } from 'luxon'
import ical, { ICalAlarmType, type ICalCalendar } from 'ical-generator'
import type { CommunityStream } from './communityScheduleData.ts'

// Events with start and end, linking the channel

const summary = (stream: CommunityStream) =>
  [stream.title, stream.owner?.username.trim()].filter(Boolean).join(' - ')

const details = (stream: CommunityStream) =>
  [stream.subtitle, stream.description].filter(Boolean).join('\n\n')

/** Adds one stream (15 min reminder). */
export const addCommunityEvent = (
  calendar: ICalCalendar,
  stream: CommunityStream,
) => {
  const start = DateTime.fromJSDate(stream.start)
  calendar.createEvent({
    id: `jjcommunity${start.year}_${stream.id}`,
    start,
    end: DateTime.fromJSDate(stream.end),
    summary: summary(stream),
    description: details(stream) || undefined,
    url: stream.channel?.url ?? null,
    alarms: [
      {
        type: ICalAlarmType.display,
        triggerBefore: start.minus(Duration.fromObject({ minutes: 15 })),
      },
    ],
  })
}

/** Downloads these streams as one .ics file. */
export const downloadCommunityIcs = (
  filename: string,
  streams: CommunityStream[],
) => {
  const calendar = ical({ name: 'Jingle Jam Community' })
  for (const stream of streams) addCommunityEvent(calendar, stream)
  const a = document.createElement('a')
  a.setAttribute(
    'href',
    'data:text/calendar;charset=utf8,' +
      encodeURIComponent(calendar.toString()),
  )
  a.setAttribute('download', filename)
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
}

const utc = (date: Date) =>
  DateTime.fromJSDate(date).toUTC().toFormat("yyyyLLdd'T'HHmmss'Z'")

export const communityGoogleCalendarUrl = (stream: CommunityStream) => {
  const text = [details(stream), stream.channel?.url]
    .filter(Boolean)
    .join('\n')
  return (
    'https://calendar.google.com/calendar/render?action=TEMPLATE' +
    `&text=${encodeURIComponent(summary(stream))}` +
    `&dates=${utc(stream.start)}/${utc(stream.end)}` +
    `&details=${encodeURIComponent(text)}`
  )
}
