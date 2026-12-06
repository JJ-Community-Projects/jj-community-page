import { createEffect, createSignal, on, onCleanup } from 'solid-js'
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/solid-query'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import type {
  DonationFilter,
  DonationReaderEvent,
  DonationRow,
  DonationSort,
} from '../../../lib/schema/donationReader.ts'
import {
  addTotal,
  applyRead,
  applyReadAll,
  hasRow,
  insertNewest,
  type ListData,
  newlyReadIds,
  removeRow,
  removeRows,
  replaceRow,
} from './feedCache.ts'
import { errorCode, retryUnlessFinal } from './format.ts'
import { matchesFilter } from './matchesFilter.ts'

/** Socket state as this loop sees it (the link reconnects dropped sockets itself). */
export type Connection =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  /** Token renewal refused: access lost while connected. */
  | 'refused'
  /** First call refused: not one of the caller's campaigns. */
  | 'forbidden'
  /** Tiltify (or the campaign list) is unavailable; retrying. */
  | 'unavailable'

const LIST_REFRESH_MS = 5_000
/** Event-driven overview refresh throttle (leading + trailing). */
const OVERVIEW_REFRESH_MS = 2_000
/** Also polled: "Last 12 hours" moves with the clock, and missed events are caught up. */
const OVERVIEW_POLL_MS = 30_000
const FRESH_MS = 1_000
const ANNOUNCE_MS = 1_500

/** Server's default page size. */
const DEFAULT_LIMIT = 50

type ListKeyInput = {
  input?: {
    query?: { sort?: DonationSort; filter?: DonationFilter; offset?: number; limit?: number }
  }
}

/** Sort, filter and page of a cached list query, read from its oRPC key. */
const queryOfKey = (key: QueryKey) => {
  const query = (key[1] as ListKeyInput | undefined)?.input?.query
  return {
    sort: query?.sort ?? 'newest',
    filter: query?.filter ?? {},
    offset: query?.offset ?? 0,
    limit: query?.limit ?? DEFAULT_LIMIT,
  }
}

const isUnreadOnly = (key: QueryKey) => queryOfKey(key).filter.unreadOnly === true

/**
 * Rows that stop belonging on the shown page stay cached and go to `leave` (dropped and refetched once
 * their exit animation ends); other cached pages drop them at once and refetch when next shown.
 */
export type RowExits = {
  /** This key's list is on screen (not as a placeholder for another). */
  shows: (key: QueryKey) => boolean
  leave: (ids: string[]) => void
  /** Rows that belong again (marked unread): cancel their exits. */
  stay: (ids: string[]) => void
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })

/** One cache entry per campaign, shared by every consumer. */
export const statusQueryOptions = (campaignId: string) =>
  orpcPrivate.donationReader.status.queryOptions({
    input: { campaignId },
    retry: retryUnlessFinal,
    staleTime: 30_000,
    // The socket keeps it current
    refetchOnWindowFocus: false,
  })

export const overviewQueryOptions = (campaignId: string) =>
  orpcPrivate.donationReader.overview.queryOptions({
    input: { campaignId },
    retry: retryUnlessFinal,
    staleTime: 30_000,
    refetchInterval: OVERVIEW_POLL_MS,
    // The socket's events refresh it
    refetchOnWindowFocus: false,
  })

/**
 * Subscribes (which also opens the campaign: Tiltify subscription + backfill), merges events into
 * every cached list page and keeps status current. Once per campaign; stops on cleanup.
 */
export function useDonationFeed(options: {
  campaignId: string
  /** New rows only enter page 1 of `newest`; elsewhere they bump `newCount` (and total) instead. */
  activeView: () => { sort: DonationSort; filter: DonationFilter; page: number }
  exits?: RowExits
  /** The overview is on screen; while it isn't, its query doesn't fetch (default: shown). */
  overviewShown?: () => boolean
}) {
  const { campaignId } = options
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  const listKey = api.list.key({ type: 'query', input: { campaignId } })
  const statusKey = api.status.queryKey({ input: { campaignId } })
  const overviewKey = api.overview.queryKey({ input: { campaignId } })

  const status = useQuery(() => statusQueryOptions(campaignId))

  const [connection, setConnection] = createSignal<Connection>('connecting')
  const overview = useQuery(() => ({
    ...overviewQueryOptions(campaignId),
    enabled:
      connection() !== 'forbidden' &&
      connection() !== 'refused' &&
      (options.overviewShown?.() ?? true),
  }))
  const [newCount, setNewCount] = createSignal(0)
  const [announcement, setAnnouncement] = createSignal('')
  const [freshIds, setFreshIds] = createSignal<ReadonlySet<string>>(new Set())

  const timers = new Set<ReturnType<typeof setTimeout>>()
  const later = (ms: number, fn: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      fn()
    }, ms)
    timers.add(timer)
    return timer
  }
  onCleanup(() => timers.forEach(clearTimeout))

  // Throttled (leading + trailing): the shown page refetches, other cached pages when next shown
  let lastListRefresh = 0
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  const refreshList = () => {
    const wait = lastListRefresh + LIST_REFRESH_MS - Date.now()
    const run = () => {
      refreshTimer = undefined
      lastListRefresh = Date.now()
      void queryClient.invalidateQueries({ queryKey: listKey })
    }
    if (wait <= 0) run()
    else if (!refreshTimer) refreshTimer = later(wait, run)
  }

  let lastOverviewRefresh = 0
  let overviewTimer: ReturnType<typeof setTimeout> | undefined
  const refreshOverview = () => {
    const wait = lastOverviewRefresh + OVERVIEW_REFRESH_MS - Date.now()
    const run = () => {
      overviewTimer = undefined
      lastOverviewRefresh = Date.now()
      void queryClient.invalidateQueries({ queryKey: overviewKey })
    }
    if (wait <= 0) run()
    else if (!overviewTimer) overviewTimer = later(wait, run)
  }

  // An in-flight list fetch may come back without the change an event just made
  const refreshIfFetching = () => {
    if (queryClient.isFetching({ queryKey: listKey }) > 0) refreshList()
  }

  createEffect(
    on(
      () => status.data,
      (next, prev) => {
        if (!next || !prev) return
        const progressed =
          next.state === 'backfilling' && next.stored !== prev.stored
        const finished = next.backfillDone && !prev.backfillDone
        if (finished || progressed) {
          refreshList()
          refreshOverview()
        }
      },
    ),
  )

  // A resume only replays 60 s of events: catch up after a sleeping tab or dropped network
  const catchUp = () => {
    refreshList()
    refreshOverview()
    void queryClient.invalidateQueries({ queryKey: statusKey })
  }
  if (typeof document !== 'undefined') {
    const onVisible = () => {
      if (document.visibilityState === 'visible') catchUp()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', catchUp)
    onCleanup(() => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', catchUp)
    })
  }

  // Never names. Cleared first so the same text twice in a row is still announced
  const announce = (text: string) => {
    setAnnouncement('')
    later(50, () => setAnnouncement(text))
  }

  // Batched
  let pendingAnnounce = 0
  let announceTimer: ReturnType<typeof setTimeout> | undefined
  const announceNew = () => {
    pendingAnnounce++
    if (announceTimer) return
    announceTimer = later(ANNOUNCE_MS, () => {
      announceTimer = undefined
      const n = pendingAnnounce
      pendingAnnounce = 0
      announce(n === 1 ? '1 new donation' : `${n} new donations`)
    })
  }

  const markFresh = (id: string) => {
    setFreshIds((ids) => new Set(ids).add(id))
    later(FRESH_MS, () =>
      setFreshIds((ids) => {
        const next = new Set(ids)
        next.delete(id)
        return next
      }),
    )
  }

  // Stale without fetching: refetches when next shown
  const staleLater = (key: QueryKey) =>
    void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' })

  // Enters page 1 of every matching `newest` list; other matching pages only get `total` + 1
  // (its place there isn't known) and refetch when next shown
  const onNewDonation = (row: DonationRow) => {
    announceNew()
    let inserted = false
    for (const [key, data] of queryClient.getQueriesData<ListData>({
      queryKey: listKey,
    })) {
      if (!data) continue
      const { sort, filter, offset, limit } = queryOfKey(key)
      if (!matchesFilter(row, filter)) continue
      if (hasRow(data, row.id)) {
        queryClient.setQueryData(key, replaceRow(data, row))
      } else if (sort === 'newest' && offset === 0) {
        const next = insertNewest(data, row, limit)
        queryClient.setQueryData(key, next)
        if (hasRow(next, row.id)) inserted = true
      } else {
        queryClient.setQueryData(key, addTotal(data, 1))
        staleLater(key)
      }
    }
    if (inserted) markFresh(row.id)
    const active = options.activeView()
    const firstNewest = active.sort === 'newest' && active.page === 1
    if (!firstNewest && matchesFilter(row, active.filter)) setNewCount((n) => n + 1)
  }

  const shown = (key: QueryKey) => options.exits?.shows(key) === true

  /**
   * A read change (`applyRead` / `applyReadAll`) in every cached page. Unread-only pages lose rows
   * that became read: the shown one via their exit (then refetch), others at once.
   * `unmarked`: ids marked unread; unread-only pages lacking them refetch or go stale.
   * `marked`: ids (or 'all') a server event marked read; off-page ones refresh the shown page.
   */
  const changeReads = (
    apply: (data: ListData) => ListData,
    unmarked: readonly string[] = [],
    marked: readonly string[] | 'all' = [],
  ) => {
    for (const [key, data] of queryClient.getQueriesData<ListData>({
      queryKey: listKey,
    })) {
      if (!data) continue
      let next = apply(data)
      let leaving: string[] = []
      // Mark stale after the write: setQueryData clears TanStack's invalidated flag
      let markStale = false
      let refetch = false
      if (isUnreadOnly(key)) {
        const isShown = shown(key)
        const read = newlyReadIds(data, next)
        if (read.length > 0) {
          if (isShown) leaving = read
          else next = removeRows(next, read)
        }
        refetch = unmarked.some((id) => !hasRow(data, id))
        const elsewhere = marked === 'all' || marked.some((id) => !hasRow(data, id))
        if (isShown && elsewhere) refreshList()
        else if (!isShown && (elsewhere || read.length > 0)) markStale = true
      }
      if (next !== data) queryClient.setQueryData(key, next)
      if (refetch) void queryClient.invalidateQueries({ queryKey: key, exact: true })
      else if (markStale) staleLater(key)
      // After the write: the reader drops rows it can't animate from the cache itself
      if (leaving.length > 0) options.exits?.leave(leaving)
      // Unread again mid-exit: they stay
      if (unmarked.length > 0 && isUnreadOnly(key) && shown(key)) {
        options.exits?.stay([...unmarked])
      }
    }
  }

  /** Drops read rows from every unread-only page (totals follow). */
  const dropFromUnreadLists = (ids: readonly string[]) => {
    queryClient.setQueriesData<ListData>(
      { queryKey: listKey, predicate: (query) => isUnreadOnly(query.queryKey) },
      (data) => (data ? removeRows(data, ids) : data),
    )
    // After the write (it clears the invalidated flag): other pages shifted too, reload when opened
    void queryClient.invalidateQueries({
      queryKey: listKey,
      refetchType: 'none',
      predicate: (query) => !shown(query.queryKey),
    })
  }

  // Replaced where it still matches the page's filter, else dropped (the shown page via its exit)
  const onEditedDonation = (row: DonationRow) => {
    for (const [key, data] of queryClient.getQueriesData<ListData>({
      queryKey: listKey,
    })) {
      if (!data) continue
      const { filter } = queryOfKey(key)
      const matches = matchesFilter(row, filter)
      if (hasRow(data, row.id)) {
        if (matches) queryClient.setQueryData(key, replaceRow(data, row))
        else if (shown(key)) {
          queryClient.setQueryData(key, replaceRow(data, row))
          options.exits?.leave([row.id])
        } else {
          queryClient.setQueryData(key, removeRow(data, row.id))
          staleLater(key)
        }
      } else if (matches) {
        // Now matches a page it wasn't in: refetch when shown
        staleLater(key)
      }
    }
  }

  const onEvent = (event: DonationReaderEvent) => {
    refreshIfFetching()
    switch (event.event) {
      case 'donation':
        // Edits too: they move amounts, and a new donation brings match progress
        refreshOverview()
        if (event.isNew) onNewDonation(event.donation)
        else onEditedDonation(event.donation)
        return
      case 'read':
        refreshOverview()
        changeReads(
          (data) => applyRead(data, event.donationIds, event.read, event.by, event.at),
          event.read ? [] : event.donationIds,
          event.read ? event.donationIds : [],
        )
        return
      case 'readAll':
        refreshOverview()
        changeReads((data) => applyReadAll(data, event.upTo, event.by, event.at), [], 'all')
        return
      case 'status':
        queryClient.setQueryData(statusKey, event.status)
        return
    }
  }

  // Retries with back-off; stops for good once access is gone
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  const stop = (state: Connection) => {
    setConnection(state)
    controller.abort()
  }

  void (async () => {
    const signal = controller.signal
    let delay = 2_000
    let connected = false
    while (!signal.aborted) {
      try {
        const events = await api.subscribe.call(
          { campaignId },
          {
            signal,
            context: { tokenRenewal: { onRefused: () => stop('refused') } },
          },
        )
        setConnection('live')
        delay = 2_000
        connected = true
        // Campaign open now: catch up on anything missed before
        void queryClient.invalidateQueries({ queryKey: statusKey })
        void queryClient.invalidateQueries({ queryKey: listKey })
        void queryClient.invalidateQueries({ queryKey: overviewKey })
        for await (const event of events) onEvent(event)
      } catch (error) {
        if (signal.aborted) return
        const code = errorCode(error)
        if (code === 'UNAUTHORIZED') return stop('refused')
        if (code === 'FORBIDDEN' || code === 'NOT_FOUND') return stop('forbidden')
        // Per error, so an earlier Tiltify outage doesn't stick to a later network error
        setConnection(
          code === 'SERVICE_UNAVAILABLE'
            ? 'unavailable'
            : connected
              ? 'reconnecting'
              : 'connecting',
        )
        // Error code only, no donation data
        console.error('donation reader subscription', code ?? 'error')
      }
      if (signal.aborted) return
      // Server closed the feed without an error
      if (connection() === 'live') setConnection('reconnecting')
      await sleep(delay, signal)
      delay = Math.min(delay * 2, 30_000)
    }
  })()

  return {
    status,
    /** Whole-campaign counts (total, last 12 hours, read, unread). */
    overview,
    connection,
    /** New donations matching the shown list but not on the page (any page but newest page 1). */
    newCount,
    clearNewCount: () => setNewCount(0),
    announcement,
    /** Polite live-region message (never donor data). */
    announce,
    /** Rows that just arrived live (enter animation). */
    freshIds,
    changeReads,
    dropFromUnreadLists,
    /** Throttled; for own read changes before their event is back. */
    refreshOverview,
  }
}
