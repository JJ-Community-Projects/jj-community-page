import { DateTime } from 'luxon'
import type {
  FullCommunitySchedule,
  UserDisplay,
} from '../../lib/orpc/private/jjData/contract.ts'
import { getStreamColor } from '../../functions/jjDatesToColors.ts'

export interface CommunityChannel {
  url: string
  twitch: boolean
  handle: string
}

export interface CommunityTag {
  name: string
  slug: string
  color: string
}

/** One community stream, flattened for the experimental schedule. */
export interface CommunityStream {
  id: number
  title: string
  subtitle?: string
  description?: string
  start: Date
  end: Date
  tbd: boolean
  tags: CommunityTag[]
  owner?: UserDisplay
  participants: UserDisplay[]
  /** The owner's profile picture. */
  picture?: string
  channel?: CommunityChannel
  /** The day's colour (as on the current community schedule). */
  color: string
}

/** A day in the viewer's timezone; days without streams between the first and the last are kept. */
export interface CommunityDay {
  /** yyyy-MM-dd in the viewer's timezone */
  key: string
  date: DateTime
  color: string
  streams: CommunityStream[]
}

/** An oRPC JSON response ({ json, meta }): `meta` entries `[type, ...path]`, type 1 is a Date. */
interface OrpcJsonPayload {
  json: unknown
  meta?: [number, ...(string | number)[]][]
}

const DATE_TYPE = 1

/** Turns the Date entries of an oRPC JSON response back into Dates (the only other types it uses). */
export const reviveOrpcJson = <T>(payload: OrpcJsonPayload): T => {
  const root = { value: payload.json } as Record<string | number, unknown>
  for (const [type, ...path] of payload.meta ?? []) {
    if (type !== DATE_TYPE) continue
    let parent = root
    let key: string | number = 'value'
    for (const segment of path) {
      parent = parent[key] as Record<string | number, unknown>
      key = segment
    }
    parent[key] = new Date(parent[key] as string)
  }
  return root.value as T
}

/** The owner's Twitch channel, else YouTube when that is their main platform. */
const channelOf = (owner?: UserDisplay): CommunityChannel | undefined => {
  if (!owner) return undefined
  const youtube = owner.youtubeUrl
  if (owner.primaryLiveStream === 'youtube' && youtube) {
    const handle = /youtube\.com\/(@?[^/?#]+)/i.exec(youtube)?.[1] ?? youtube
    return { url: youtube, twitch: false, handle }
  }
  if (owner.twitchLogin) {
    return {
      url: `https://www.twitch.tv/${owner.twitchLogin}`,
      twitch: true,
      handle: owner.twitchLogin,
    }
  }
  return undefined
}

const dayKey = (date: Date) => DateTime.fromJSDate(date).toFormat('yyyy-MM-dd')

/** The streams in start order, grouped by day in the viewer's timezone (gaps filled). */
export const toCommunityDays = (
  schedule: FullCommunitySchedule,
): CommunityDay[] => {
  const streams = schedule.streams
    .filter((item) => item.stream.visible)
    .map(({ stream, owner }): CommunityStream => {
      const start = DateTime.fromJSDate(stream.start)
      return {
        id: stream.id,
        title: stream.title,
        subtitle: stream.subtitle ?? undefined,
        description: stream.description ?? undefined,
        start: stream.start,
        end: stream.end,
        tbd: stream.isTimeTBD === true,
        tags: stream.tags,
        owner,
        participants: stream.participants,
        picture: owner?.profileImage || undefined,
        channel: channelOf(owner),
        color: getStreamColor(start.toLocal()),
      }
    })
    .sort((a, b) => a.start.getTime() - b.start.getTime() || a.id - b.id)

  const byDay = new Map<string, CommunityStream[]>()
  for (const stream of streams) {
    const key = dayKey(stream.start)
    byDay.set(key, [...(byDay.get(key) ?? []), stream])
  }
  const keys = [...byDay.keys()].sort()
  if (!keys.length) return []

  const days: CommunityDay[] = []
  const last = DateTime.fromISO(keys[keys.length - 1])
  for (
    let date = DateTime.fromISO(keys[0]);
    date <= last;
    date = date.plus({ days: 1 })
  ) {
    const key = date.toFormat('yyyy-MM-dd')
    days.push({
      key,
      date,
      color: getStreamColor(date),
      streams: byDay.get(key) ?? [],
    })
  }
  return days
}

/** Weeks of seven days from the first day (the last one may be shorter). */
export const toWeeks = (days: CommunityDay[]): CommunityDay[][] => {
  const weeks: CommunityDay[][] = []
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7))
  return weeks
}
