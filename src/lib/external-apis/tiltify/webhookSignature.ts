// Tiltify webhook signatures: `X-Tiltify-Signature` is the base64 HMAC-SHA256 of
// `<X-Tiltify-Timestamp>.<raw body>`, keyed with the endpoint's signing key as UTF-8 text.
// Plain Web Crypto (no Workers-only imports) so unit tests can run it in Node.

const encoder = new TextEncoder()

/** A byte view of exactly the given bytes (a pooled Buffer's `.buffer` is the whole pool). */
function bytesOf(data: ArrayBuffer | Uint8Array): Uint8Array {
  return ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
}

function signedMessage(timestamp: string, rawBody: ArrayBuffer | Uint8Array): Uint8Array<ArrayBuffer> {
  const prefix = encoder.encode(`${timestamp}.`)
  const body = bytesOf(rawBody)
  const message = new Uint8Array(prefix.byteLength + body.byteLength)
  message.set(prefix, 0)
  message.set(body, prefix.byteLength)
  return message
}

async function hmacSha256(secret: string, message: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, message))
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Strict base64: null unless it re-encodes to the same text (`atob` allows missing padding, whitespace). */
function fromBase64(text: string): Uint8Array | null {
  if (text === '') return null
  let binary: string
  try {
    binary = atob(text)
  } catch {
    return null
  }
  if (btoa(binary) !== text) return null
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

/** Constant-time compare: `===` and early-exit loops leak how many leading bytes match. */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false
  let diff = 0
  for (let i = 0; i < a.byteLength; i++) diff |= a[i] ^ b[i]
  return diff === 0
}

/** The base64 signature Tiltify sends for this timestamp and raw body. */
export async function tiltifySignature(
  secret: string,
  timestamp: string,
  rawBody: ArrayBuffer | Uint8Array,
): Promise<string> {
  return toBase64(await hmacSha256(secret, signedMessage(timestamp, rawBody)))
}

/** Checks an `X-Tiltify-Signature` value against timestamp + raw body. Invalid base64 is false. */
export async function verifyTiltifySignature(
  secret: string,
  timestamp: string,
  rawBody: ArrayBuffer | Uint8Array,
  signature: string,
): Promise<boolean> {
  const provided = fromBase64(signature.trim())
  if (!provided) return false
  const expected = await hmacSha256(secret, signedMessage(timestamp, rawBody))
  return constantTimeEqual(provided, expected)
}
