import { getEntry, type CollectionEntry } from 'astro:content'
import { twitchThumbnail } from '../../../utils/twitchImages.ts'

const TWITTER_IMAGE_HOST = 'https://pbs.twimg.com/'

/**
 * Creator avatar for the Twitch extension. Its CSP only loads images from allowlisted hosts
 * (Bluesky's CDN is blocked), so prefer the Twitch picture, then a Twitter one, then whatever
 * `profileImage` the content defines. The website keeps using `profileImage` as is.
 */
export async function extensionCreatorAvatar(
  creator: CollectionEntry<'creators'>['data'],
): Promise<string | undefined> {
  const twitch = creator.twitchUser
    ? (await getEntry(creator.twitchUser))?.data.profile_image_url
    : undefined

  const images = [
    creator.profileImage?.medium,
    creator.profileImage?.large,
    creator.profileImage?.small,
  ].filter((url): url is string => !!url)

  const twitter =
    creator.links?.find((l) => l.type === 'twitter' && l.avatar)?.avatar ??
    images.find((url) => url.startsWith(TWITTER_IMAGE_HOST))

  return twitchThumbnail(twitch || twitter || images[0])
}

/** Same as {@link extensionCreatorAvatar}, looked up by creator id; falls back to `fallback`. */
export async function extensionCreatorAvatarById(
  id: string,
  fallback: string | undefined,
): Promise<string | undefined> {
  const entry = await getEntry('creators', id)
  return entry ? await extensionCreatorAvatar(entry.data) : twitchThumbnail(fallback)
}
