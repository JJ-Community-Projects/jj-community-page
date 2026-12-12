import { chunk } from './chunk.ts'

// Storage get() takes at most 128 keys per call.
const MAX_KEYS_PER_GET = 128

/**
 * Writes only the entries whose value differs from the stored one, and returns how many it wrote.
 * Every key of a put() is billed as a written row, changed or not, while reads cost almost
 * nothing. The refresh ticks rewrite thousands of mostly unchanged keys, so they compare first.
 */
export async function putChanged(
  storage: DurableObjectStorage,
  entries: Record<string, unknown>,
): Promise<number> {
  const changed: Record<string, unknown> = {}
  for (const keys of chunk(Object.keys(entries), MAX_KEYS_PER_GET)) {
    const stored = await storage.get(keys)
    for (const key of keys) {
      if (!sameStored(stored.get(key), entries[key])) changed[key] = entries[key]
    }
  }
  const count = Object.keys(changed).length
  if (count > 0) await storage.put(changed)
  return count
}

/**
 * Deep equality of two stored (structured-clone) values. Object key order is ignored. Dates are
 * compared by time: sameJson sees every two Dates as equal. Maps and Sets always count as changed.
 */
export function sameStored(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
  }
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false
  // Not compared: written as changed.
  if (a instanceof Map || a instanceof Set || b instanceof Map || b instanceof Set) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  const keys = Object.keys(x)
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameStored(x[key], y[key]))
  )
}
