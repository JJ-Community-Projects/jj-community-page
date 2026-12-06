import { createEffect, createSignal, on, onCleanup, untrack } from 'solid-js'
import { useQuery, useQueryClient } from '@tanstack/solid-query'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import type { DonationReaderPrefs } from '../../../lib/schema/donationReader.ts'
import { retryUnlessFinal } from './format.ts'
import { DEFAULT_VIEW, fromSavedView, type ReaderView, toSavedView } from './view.ts'

const SAVE_VIEW_DEBOUNCE_MS = 1_000

/**
 * Restores the saved view once prefs load (or fail), then saves changes debounced, never before the
 * restore. A pending save is flushed on unmount.
 */
export function useSavedView(options: { enabled: () => boolean }) {
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  // Keep cached prefs in sync with saves, so a remount restores the latest view
  const patchPrefs = (patch: Partial<DonationReaderPrefs>) =>
    queryClient.setQueryData(api.prefs.queryKey(), (old) => (old ? { ...old, ...patch } : old))

  const prefs = useQuery(() =>
    api.prefs.queryOptions({
      enabled: options.enabled(),
      retry: retryUnlessFinal,
      staleTime: Number.POSITIVE_INFINITY,
    }),
  )
  const prefsSettled = () => prefs.isSuccess || prefs.isError

  const [view, setView] = createSignal<ReaderView>(DEFAULT_VIEW)
  /** `view` holds the saved view (or the default when prefs failed). */
  const [restored, setRestored] = createSignal(false)

  let lastSaved = ''
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let pendingSave: (() => void) | undefined
  // Flush on unmount (e.g. admin section collapsed)
  onCleanup(() => {
    clearTimeout(saveTimer)
    pendingSave?.()
  })
  createEffect(() => {
    if (untrack(restored) || !prefsSettled()) return
    const initial = fromSavedView(untrack(() => prefs.data?.view) ?? null)
    lastSaved = JSON.stringify(toSavedView(initial))
    setView(initial)
    setRestored(true)
  })
  createEffect(
    on(
      view,
      (current) => {
        if (!restored()) return
        const saved = toSavedView(current)
        const json = JSON.stringify(saved)
        // Cancel first: returning to the saved view within the debounce drops the pending save
        clearTimeout(saveTimer)
        pendingSave = undefined
        if (json === lastSaved) return
        const save = () => {
          pendingSave = undefined
          lastSaved = json
          patchPrefs({ view: saved })
          api.setView.call({ view: saved }).catch(() => {
            // Next change retries
            lastSaved = ''
          })
        }
        pendingSave = save
        saveTimer = setTimeout(save, SAVE_VIEW_DEBOUNCE_MS)
      },
      { defer: true },
    ),
  )

  return { prefs, prefsSettled, patchPrefs, view, setView, restored }
}
