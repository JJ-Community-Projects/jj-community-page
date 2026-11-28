import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'

export interface HeadlinerChannel {
  url: string
  twitch: boolean
  /** "rtgame" for twitch.tv/rtgame, "@smosh" for youtube.com/@smosh */
  handle: string
}

/** The channel name from a channel URL: "twitch.tv/rtgame" → "rtgame", "youtube.com/@smosh" → "@smosh". */
const handleOf = (url: string) =>
  /(?:twitch\.tv|youtube\.com)\/(@?[^/?#]+)/i.exec(url)?.[1] ?? url

/**
 * A headliner's channel: its first creator's Twitch, else YouTube link (the content's creator order).
 * The Yogs schedule always points at the Yogscast channel instead.
 */
export const headlinerChannel = (stream: YogsStream): HeadlinerChannel | undefined => {
  const links = stream.creators?.[0]?.links ?? []
  const find = (type: string) => links.find((l) => l.type.toLowerCase() === type)?.url
  const twitch = find('twitch')
  if (twitch) return { url: twitch, twitch: true, handle: handleOf(twitch) }
  const youtube = find('youtube')
  return youtube ? { url: youtube, twitch: false, handle: handleOf(youtube) } : undefined
}
