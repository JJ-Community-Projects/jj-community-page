import { PhotonImage, resize, SamplingFilter } from '@cf-wasm/photon'
import { putCache } from './kvCache.ts'

// Cause logos for the Twitch extension, served inline as `data:` URLs.
// Twitch's CSP only lets an extension load <img> from the image domains fixed at review time
// (`img-src`), plus `data:` and `blob:`. The Jingle Jam dashboard moved the 2026 logos to a host
// that is not on the extension's list, and a new extension version needs another review. The
// extension renders `logo` as-is, so returning the image itself (shrunk to a few KB) keeps working
// whatever host the logos move to next. (F-100)

/** Longest side in px. The extension shows logos at 48 px at most: 2x for high-DPI screens. */
export const LOGO_SIZE = 96
/** v1: 96 px webp. Bump when the output format changes so old entries are not served. */
const KV_PREFIX = 'cause-logo:v1:'
const KV_TTL_SECONDS = 24 * 60 * 60
const FETCH_TIMEOUT_MS = 5_000
const MAX_SOURCE_BYTES = 2 * 1024 * 1024
/** A logo photon can't decode (e.g. SVG) is inlined as-is only up to this size. */
const MAX_RAW_INLINE_BYTES = 64 * 1024
/** After a failed fetch, the original URL is returned for this long before trying again. */
const RETRY_AFTER_MS = 60_000

// Per isolate: logos rarely change, and there are only a handful of them.
const inlined = new Map<string, string>()
const failedUntil = new Map<string, number>()
const pending = new Map<string, Promise<string>>()

/**
 * `url` as a `data:` URL: from this isolate, else KV, else fetched and shrunk to LOGO_SIZE webp.
 * Never throws: on any failure the original URL comes back, which is no worse than not inlining.
 * Anything that isn't an https URL (an already inlined logo, an empty string) is returned unchanged.
 */
export async function inlineLogo(kv: KVNamespace, url: string): Promise<string> {
  if (!url.startsWith('https://')) return url
  const hit = inlined.get(url)
  if (hit) return hit
  if ((failedUntil.get(url) ?? 0) > Date.now()) return url
  let load = pending.get(url)
  if (!load) {
    load = loadLogo(kv, url).finally(() => pending.delete(url))
    pending.set(url, load)
  }
  return load
}

/** The causes with each `logo` inlined (see inlineLogo). */
export function inlineCauseLogos<T extends { logo: string }>(
  kv: KVNamespace,
  causes: T[],
): Promise<T[]> {
  return Promise.all(causes.map((c) => inlineCauseLogo(kv, c)))
}

/** The cause with its `logo` inlined (see inlineLogo); null and undefined pass through. */
export async function inlineCauseLogo<T extends { logo: string } | null | undefined>(
  kv: KVNamespace,
  cause: T,
): Promise<T> {
  if (!cause) return cause
  return { ...cause, logo: await inlineLogo(kv, cause.logo) }
}

async function loadLogo(kv: KVNamespace, url: string): Promise<string> {
  const key = KV_PREFIX + (await sha256Hex(url))
  try {
    const stored = await kv.get(key)
    if (stored) {
      inlined.set(url, stored)
      return stored
    }
  } catch (e) {
    console.error('cause logo KV read failed', e)
  }
  try {
    const dataUrl = await fetchAsDataUrl(url)
    inlined.set(url, dataUrl)
    await putCache(kv, key, dataUrl, { expirationTtl: KV_TTL_SECONDS })
    return dataUrl
  } catch (e) {
    console.error('cause logo not inlined', url, e)
    failedUntil.set(url, Date.now() + RETRY_AFTER_MS)
    return url
  }
}

async function fetchAsDataUrl(url: string): Promise<string> {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
  if (!type.startsWith('image/')) throw new Error(`not an image: ${type || 'no Content-Type'}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength > MAX_SOURCE_BYTES) throw new Error(`too large: ${bytes.byteLength} bytes`)

  const small = shrinkToWebp(bytes)
  if (small) return `data:image/webp;base64,${toBase64(small)}`
  if (bytes.byteLength <= MAX_RAW_INLINE_BYTES) return `data:${type};base64,${toBase64(bytes)}`
  throw new Error(`could not decode and too large to inline as-is: ${bytes.byteLength} bytes`)
}

/** The image as webp with its longest side at most LOGO_SIZE, or null if photon can't decode it. */
function shrinkToWebp(bytes: Uint8Array): Uint8Array | null {
  let image: PhotonImage | undefined
  let resized: PhotonImage | undefined
  try {
    image = PhotonImage.new_from_byteslice(bytes)
    const width = image.get_width()
    const height = image.get_height()
    const scale = LOGO_SIZE / Math.max(width, height)
    if (scale >= 1) return image.get_bytes_webp()
    resized = resize(
      image,
      Math.max(1, Math.round(width * scale)),
      Math.max(1, Math.round(height * scale)),
      SamplingFilter.Lanczos3,
    )
    return resized.get_bytes_webp()
  } catch (e) {
    console.warn('cause logo could not be resized', e)
    return null
  } finally {
    resized?.free()
    image?.free()
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
