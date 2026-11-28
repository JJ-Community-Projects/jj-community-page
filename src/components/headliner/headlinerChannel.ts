import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'

export interface HeadlinerChannel {
  url: string
  twitch: boolean
  handle: string
}

/** "twitch.tv/rtgame" → "rtgame", "youtube.com/@smosh" → "@smosh" */
const handleOf = (url: string) =>
  /(?:twitch\.tv|youtube\.com)\/(@?[^/?#]+)/i.exec(url)?.[1] ?? url

/** The first creator's Twitch, else YouTube channel. */
export const headlinerChannel = (
  stream: YogsStream,
): HeadlinerChannel | undefined => {
  const links = stream.creators?.[0]?.links ?? []
  const find = (type: string) =>
    links.find((l) => l.type.toLowerCase() === type)?.url
  const twitch = find('twitch')
  if (twitch) return { url: twitch, twitch: true, handle: handleOf(twitch) }
  const youtube = find('youtube')
  return youtube
    ? { url: youtube, twitch: false, handle: handleOf(youtube) }
    : undefined
}
