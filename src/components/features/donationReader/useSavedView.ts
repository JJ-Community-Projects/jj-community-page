import { createEffect, createSignal, on, onCleanup, untrack } from 'solid-js'
import { useQuery, useQueryClient } from '@tanstack/solid-query'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import type { DonationReaderPrefs } from '../../../lib/schema/donationReader.ts'
import { retryUnlessFinal } from './format.ts'
import { DEFAULT_VIEW, fromSavedView, type ReaderView, toSavedView } from './view.ts'

const SAVE_VIEW_DEBOUNCE_MS = 1_000

/**
 * The visitor's reader prefs and the view (sort, filters, "Show read", page size) they saved:
 * restored once the prefs have loaded (or failed), then saved on change, debounced, and never
 * before the restore. A change still waiting on unmount is saved right away.
 */
export function useSavedView(options: { enabled: () => boolean }) {
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  // The cached prefs follow what this session saves, so a remount restores the latest view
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
  /** The saved view is in `view` (or the default, when the prefs failed). */
  const [restored, setRestored] = createSignal(false)

  let lastSaved = ''
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let pendingSave: (() => void) | undefined
  // Unmounted (the admin section collapsed) with a change still waiting: save it now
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
        // Cancel first: back to the saved view within the debounce must drop the pending save
        clearTimeout(saveTimer)
        pendingSave = undefined
        if (json === lastSaved) return
        const save = () => {
          pendingSave = undefined
          lastSaved = json
          patchPrefs({ view: saved })
          api.setView.call({ view: saved }).catch(() => {
            // Not saved: the next change tries again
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
