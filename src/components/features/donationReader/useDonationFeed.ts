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

/** The socket, as far as this loop can see it (the link reconnects dropped sockets by itself). */
export type Connection =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  /** Token renewal refused: the reader lost access while connected. */
  | 'refused'
  /** The first call was refused: not one of the caller's campaigns. */
  | 'forbidden'
  /** Tiltify (or the campaign list) is unavailable; retrying. */
  | 'unavailable'

const LIST_REFRESH_MS = 5_000
/** The overview refreshes at most this often from events (leading + trailing). */
const OVERVIEW_REFRESH_MS = 2_000
/** Polled as well: "Last 12 hours" moves with the clock, and a missed event is caught up. */
const OVERVIEW_POLL_MS = 30_000
const FRESH_MS = 1_000
const ANNOUNCE_MS = 1_500

/** The list's page size when a query doesn't name one (the server's default). */
const DEFAULT_LIMIT = 50

type ListKeyInput = {
  input?: {
    query?: { sort?: DonationSort; filter?: DonationFilter; offset?: number; limit?: number }
  }
}

/** The sort, filter and page a cached list query was made with (from its oRPC key). */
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
 * The page on screen animates rows out of itself. For its key, rows that stop belonging (read in
 * an unread-only list, an edit that no longer matches) stay in the cache and are handed to `leave`;
 * the reader drops them when their exit ends (and refetches the page to fill the gap). Every other
 * cached page loses them right away and is refetched the next time it shows.
 */
export type RowExits = {
  /** The list with this key is the one on screen (not a placeholder for another). */
  shows: (key: QueryKey) => boolean
  leave: (ids: string[]) => void
  /** Rows that belong again (marked unread): exits of theirs are called back. */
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

/** The campaign's status (one cache entry per campaign, shared by everything that shows it). */
export const statusQueryOptions = (campaignId: string) =>
  orpcPrivate.donationReader.status.queryOptions({
    input: { campaignId },
    retry: retryUnlessFinal,
    staleTime: 30_000,
    // The socket keeps it current
    refetchOnWindowFocus: false,
  })

/** The campaign's overview counts (one cache entry per campaign). */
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
 * The live feed of one campaign: subscribes (which also opens the campaign: Tiltify subscription
 * and backfill), merges the events into the TanStack cache of every cached list page of the
 * campaign, and keeps the status query current. Call it once per campaign; it stops on cleanup.
 */
export function useDonationFeed(options: {
  campaignId: string
  /**
   * The page the reader shows now: new rows only enter page 1 of `newest`; anywhere else they
   * bump `newCount` (and the total) instead of shifting the rows.
   */
  activeView: () => { sort: DonationSort; filter: DonationFilter; page: number }
  exits?: RowExits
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
    enabled: connection() !== 'forbidden' && connection() !== 'refused',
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

  // Refreshes the campaign's lists, at most every 5 s (leading + trailing): the page on screen
  // refetches, the other cached pages are refetched when they show next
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

  // The overview's counts, refreshed at most every 2 s (leading + trailing)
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

  /** A list being fetched right now may come back without the change an event just made. */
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

  // The socket reconnects by itself, but the server keeps only 60 s of events for a resume: after
  // a sleeping tab or a dropped network, catch up from the server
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

  // Polite announcements, never names. Cleared first, so the same text twice in a row is still
  // announced.
  const announce = (text: string) => {
    setAnnouncement('')
    later(50, () => setAnnouncement(text))
  }

  // The count of new donations, batched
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

  /** Marks a cached page stale without fetching it: it refetches the next time it shows. */
  const staleLater = (key: QueryKey) =>
    void queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' })

  /**
   * A new donation: it enters page 1 of every `newest` list it matches, at its place (the row
   * pushed off the end goes); every other cached page it matches only counts it (`total` + 1) and
   * keeps its rows (they moved, or its place in that order isn't known: refetched when shown next).
   */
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
   * A read change (`apply`: `applyRead` or `applyReadAll`) in every cached page. Unread-only pages
   * lose the rows that became read: the one on screen through their exit (then it refetches to
   * fill the gap), the others right away (refetched when shown next).
   * `unmarked`: ids marked unread; an unread-only page without them refetches (when shown) or is
   * marked stale, so they are back the next time it shows.
   * `marked`: what an event from the server marked read (ids, or 'all' for "Mark all read"). Rows
   * of other pages among them move the unread-only page on screen too: it refreshes.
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
      // Marked stale only after the write below: setQueryData clears TanStack's invalidated flag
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
      // After the write: rows it can't animate, the reader drops from the cache itself
      if (leaving.length > 0) options.exits?.leave(leaving)
      // Unread again while on their way out: they stay
      if (unmarked.length > 0 && isUnreadOnly(key) && shown(key)) {
        options.exits?.stay([...unmarked])
      }
    }
  }

  /** Drops rows from every unread-only page (they are read); each page's total follows. */
  const dropFromUnreadLists = (ids: readonly string[]) => {
    queryClient.setQueriesData<ListData>(
      { queryKey: listKey, predicate: (query) => isUnreadOnly(query.queryKey) },
      (data) => (data ? removeRows(data, ids) : data),
    )
    // After the write (it clears the invalidated flag): the other cached pages moved too, so
    // they reload when opened instead of showing their old rows and total
    void queryClient.invalidateQueries({
      queryKey: listKey,
      refetchType: 'none',
      predicate: (query) => !shown(query.queryKey),
    })
  }

  /**
   * An edit: replaced where the row still matches the page's filter, dropped where it no longer
   * does (the page on screen lets it leave with its exit, then refetches to fill the gap).
   */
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
        // Now matches a list it wasn't in: refetch when that page is shown next
        staleLater(key)
      }
    }
  }

  const onEvent = (event: DonationReaderEvent) => {
    refreshIfFetching()
    switch (event.event) {
      case 'donation':
        if (event.isNew) {
          onNewDonation(event.donation)
          refreshOverview()
        } else onEditedDonation(event.donation)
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

  // The subscription loop: retries a failed call with back-off, stops for good when access is gone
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
        // The campaign is open now; catch up on anything the list or status missed before
        void queryClient.invalidateQueries({ queryKey: statusKey })
        void queryClient.invalidateQueries({ queryKey: listKey })
        void queryClient.invalidateQueries({ queryKey: overviewKey })
        for await (const event of events) onEvent(event)
      } catch (error) {
        if (signal.aborted) return
        const code = errorCode(error)
        if (code === 'UNAUTHORIZED') return stop('refused')
        if (code === 'FORBIDDEN' || code === 'NOT_FOUND') return stop('forbidden')
        // Classified per error: a Tiltify outage earlier doesn't stick to a later network error
        setConnection(
          code === 'SERVICE_UNAVAILABLE'
            ? 'unavailable'
            : connected
              ? 'reconnecting'
              : 'connecting',
        )
        // The error itself only: no donation data
        console.error('donation reader subscription', code ?? 'error')
      }
      if (signal.aborted) return
      // The feed ended without an error (the server closed it)
      if (connection() === 'live') setConnection('reconnecting')
      await sleep(delay, signal)
      delay = Math.min(delay * 2, 30_000)
    }
  })()

  return {
    status,
    /** Counts over the whole campaign (total, last 12 hours, read, unread). */
    overview,
    connection,
    /** New donations for the shown list that aren't on the page (any page but 1 of newest). */
    newCount,
    clearNewCount: () => setNewCount(0),
    announcement,
    /** Says something in the polite live region (never donor data). */
    announce,
    /** Rows that just arrived live (for the enter animation). */
    freshIds,
    changeReads,
    dropFromUnreadLists,
    /** Refetches the overview (throttled): after an own read change, before its event is back. */
    refreshOverview,
  }
}
