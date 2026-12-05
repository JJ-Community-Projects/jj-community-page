import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  type JSX,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
  untrack,
} from 'solid-js'
import {
  hashKey,
  keepPreviousData,
  type QueryKey,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/solid-query'
import {
  FaSolidArrowUp,
  FaSolidArrowUpRightFromSquare,
  FaSolidCheckDouble,
  FaSolidChevronDown,
  FaSolidExpand,
  FaSolidEye,
  FaSolidHandHoldingHeart,
  FaSolidTriangleExclamation,
} from 'solid-icons/fa'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import type { DonationReaderStatus, DonationRow } from '../../../lib/schema/donationReader.ts'
import { Button, IconButton } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Chip, LiveBadge } from '../../ui/Labels'
import { Select } from '../../ui/Select'
import { Alert, EmptyState, Skeleton, Spinner } from '../../ui/Status'
import { cn } from '../../ui/cn'
import type { SelectedCampaign } from './CampaignSwitcher.tsx'
import { DonationFilters } from './DonationFilters.tsx'
import { DonationRowItem } from './DonationRowItem.tsx'
import {
  applyRead,
  applyReadAll,
  type ListData,
  newestCompletedAt,
  readAllIds,
  removeRows,
} from './feedCache.ts'
import {
  describeStatus,
  formatAbsolute,
  errorCode,
  plural,
  readerErrorMessage,
  retryUnlessFinal,
} from './format.ts'
import { matchesFilter } from './matchesFilter.ts'
import { Pagination } from './Pagination.tsx'
import { clampPage, pageCount, rangeText } from './pagination.ts'
import { panelClass, type ReaderMode } from './panel.ts'
import { createRowExits, type EndedExit } from './rowExit.ts'
import { focusTargetId, holdLeaving } from './rowOrder.ts'
import { type Connection, useDonationFeed } from './useDonationFeed.ts'
import { countFilters, listFilter, type ReaderView, SORT_LABELS, SORTS } from './view.ts'

const PAGE_SIZE = 50
/** "Mark all read" asks first above this many unread donations on the page. */
const CONFIRM_MARK_ALL = 20
/** Read marks set here before the server confirms them (the broadcast brings the real user id). */
const OPTIMISTIC_READER = 0
/** How long a row that came back (its read mark failed) plays the enter animation. */
const BACK_MS = 1_000

const StatusPill: Component<{
  status: DonationReaderStatus | undefined
  connection: Connection
}> = (props) => {
  const described = () => (props.status ? describeStatus(props.status) : null)
  return (
    <div class="flex flex-wrap items-center gap-2">
      <Show when={described()}>
        {(d) => (
          <span title={d().detail}>
            <Switch>
              <Match when={d().tone === 'live' && props.connection === 'live'}>
                <LiveBadge />
              </Match>
              <Match when={d().tone === 'warning'}>
                <Chip
                  size="sm"
                  icon={
                    <FaSolidTriangleExclamation
                      class="size-2.5 text-warning-700 dark:text-warning-300"
                      aria-hidden="true"
                    />
                  }
                >
                  {d().label}
                </Chip>
              </Match>
              <Match when={true}>
                <Chip size="sm">{d().label}</Chip>
              </Match>
            </Switch>
            <Show when={d().detail}>
              <span class="sr-only">{d().detail}</span>
            </Show>
          </span>
        )}
      </Show>
      <Switch>
        <Match when={props.connection === 'connecting'}>
          <Spinner label="Connecting…" class="text-fg-muted text-xs" />
        </Match>
        <Match when={props.connection === 'reconnecting'}>
          <Spinner label="Reconnecting…" class="text-fg-muted text-xs" />
        </Match>
      </Switch>
    </div>
  )
}

type DonationReaderPanelProps = {
  mode: ReaderMode
  campaign: SelectedCampaign
  view: ReaderView
  onViewChange: (view: ReaderView) => void
  /** A link to this campaign's focused view (`/dashboard/donations/<id>`): the reader alone. */
  focusedViewLink?: boolean
  /** Extra controls at the top right, before the filters chevron (the focused view's theme menu). */
  headerActions?: JSX.Element
}

/** The reader for one campaign: status, sort, filters and the live donation list. */
export const DonationReaderPanel: Component<DonationReaderPanelProps> = (props) => {
  // The panel is keyed by campaign: a new campaign mounts a new panel (and a new socket)
  const campaignId = props.campaign.id
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  const listKey = api.list.key({ type: 'query', input: { campaignId } })

  // The visitor's filters, unread only unless "Show read donations" is on
  const queryFilter = createMemo(() => listFilter(props.view), undefined, {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })

  // The page belongs to the sort and filter it was picked in: another sort, filter or "Show read
  // donations" is page 1 again. Derived rather than reset by an effect, so the old page number is
  // never fetched for the new view. (A new campaign mounts a new panel.)
  const viewSig = createMemo(() => JSON.stringify([props.view.sort, queryFilter()]))
  const [pageState, setPageState] = createSignal({ sig: '', page: 1 })
  const page = () => (pageState().sig === viewSig() ? pageState().page : 1)
  const setPage = (next: number) => setPageState({ sig: viewSig(), page: next })

  let listEl: HTMLOListElement | undefined
  let headingEl: HTMLHeadingElement | undefined
  /** The list's panel: scrolled into view on a page change. */
  let listTopEl: HTMLDivElement | undefined
  let navEl: HTMLElement | undefined
  const rowElement = (id: string) =>
    listEl?.querySelector<HTMLElement>(`[data-donation-id="${CSS.escape(id)}"]`) ?? null

  /**
   * Drops rows whose exit ended (or was cut short) from the page they were leaving (its total
   * drops with them). The page on screen then refetches, so the next rows fill the gap; while an
   * own read mark is still on its way the server may not have it yet, so the mark's answer does
   * that instead (markRead below). Other pages refetch when they show next.
   */
  const dropEnded = (ended: readonly EndedExit[]) => {
    const byKey = new Map<string, { key: QueryKey; ids: string[] }>()
    for (const { id, key } of ended) {
      const hash = hashKey(key)
      const entry = byKey.get(hash) ?? { key, ids: [] }
      entry.ids.push(id)
      byKey.set(hash, entry)
    }
    const shownHash = hashKey(listOptions().queryKey)
    const pending = untrack(pendingReads)
    for (const [hash, { key, ids }] of byKey) {
      queryClient.setQueryData<ListData>(key, (data) => (data ? removeRows(data, ids) : data))
      const isShown = hash === shownHash
      if (isShown && ids.some((id) => pending.has(id))) continue
      void queryClient.invalidateQueries({
        queryKey: key,
        exact: true,
        refetchType: isShown ? 'active' : 'none',
      })
    }
    // Pages that never held the rows moved too (their total, or rows shifting up): stale, so
    // they reload when opened
    void queryClient.invalidateQueries({
      queryKey: listKey,
      refetchType: 'none',
      predicate: (query) => !byKey.has(hashKey(query.queryKey)) && hashKey(query.queryKey) !== shownHash,
    })
  }

  // Rows leaving the list on screen (read in the unread-only view, an edit that drops them)
  const exits = createRowExits<DonationRow>({ element: rowElement, onEnd: dropEnded })

  const feed = useDonationFeed({
    campaignId,
    activeView: () => ({ sort: props.view.sort, filter: queryFilter(), page: page() }),
    exits: {
      shows: (key) => showsList(key),
      leave: (ids) => leaveRows(ids),
      stay: (ids) => exits.cancel(ids),
    },
  })
  const status = () => feed.status.data

  // One page per query (its key holds the sort, filter and offset). The previous page stays on
  // screen, dimmed, until the next one is in.
  const listOptions = () =>
    api.list.queryOptions({
      input: {
        campaignId,
        query: {
          sort: props.view.sort,
          filter: queryFilter(),
          offset: (page() - 1) * PAGE_SIZE,
          limit: PAGE_SIZE,
        },
      },
      placeholderData: keepPreviousData,
      retry: retryUnlessFinal,
      staleTime: 30_000,
      // The socket keeps it current
      refetchOnWindowFocus: false,
      enabled: feed.connection() !== 'forbidden' && feed.connection() !== 'refused',
    })
  const list = useQuery(() => listOptions())

  const total = () => list.data?.total ?? 0
  const pages = () => pageCount(total(), PAGE_SIZE)
  /**
   * The page on screen refetches (rows left it, or the server has a change it should show). The
   * campaign's other cached pages and views are marked stale too (no fetch now): their rows and
   * total moved as well, so they reload when opened instead of showing the old cache.
   */
  const refetchShown = () => {
    void queryClient.invalidateQueries({ queryKey: listKey, refetchType: 'none' })
    void queryClient.invalidateQueries({ queryKey: listOptions().queryKey, exact: true })
  }

  // Another sort or filter: the "new donations" banner belonged to the old list, and rows leaving
  // it may belong to the new one ("Show read donations" turned on): they come back, and drop out
  // of the list they were leaving
  createEffect(
    on(
      () => [props.view.sort, queryFilter()],
      () => {
        feed.clearNewCount()
        // Already page 1 by derivation; recorded, so going back to the old view starts there too
        setPage(1)
        dropEnded(exits.stopAll())
        exits.release([...exits.gone()])
      },
      { defer: true },
    ),
  )

  /** The list with this key is the one on screen (not shown as a placeholder for another). */
  const showsList = (key: QueryKey) =>
    !list.isPlaceholderData && hashKey(key) === hashKey(listOptions().queryKey)

  const rows = createMemo(() => (list.data as ListData | undefined)?.items ?? [])
  const rowById = createMemo(() => new Map(rows().map((row) => [row.id, row])))
  // Rendered by id: a read mark or an edit updates the row in place (focus and state stay).
  // Leaving rows stay until their exit ends, even when a refetch has dropped them already; ended
  // ones are skipped until the cache has caught up.
  const ids = createMemo<string[]>((prev) => {
    const gone = exits.gone()
    const current = rows()
      .map((row) => row.id)
      .filter((id) => !gone.has(id))
    return holdLeaving(prev, current, exits.leaving())
  }, [])
  const rowOf = (id: string) => rowById().get(id) ?? exits.heldRow(id)

  /**
   * Keyboard users aren't dropped to <body> when the focused row leaves: focus moves to the next
   * row's read toggle (or the previous one's, or the campaign heading when none is left).
   */
  const moveFocusOff = (leaving: readonly string[]) => {
    const active = document.activeElement
    if (!active || !listEl?.contains(active)) return
    const from = leaving.find((id) => rowElement(id)?.contains(active))
    if (!from) return
    const going = new Set(leaving)
    const target = focusTargetId(ids(), from, (id) => going.has(id) || exits.isLeaving(id))
    const toggle = target
      ? rowElement(target)?.querySelector<HTMLElement>('[data-read-toggle]')
      : null
    ;(toggle ?? headingEl)?.focus()
  }

  /**
   * Rows of the list on screen that no longer belong in it: rendered ones leave with the exit
   * (dropped from the cache when it ends), the rest are dropped right away.
   */
  const leaveRows = (leaveIds: readonly string[]) => {
    const key = listOptions().queryKey
    const current = rowById()
    const rendered = new Set(ids())
    const animate = leaveIds.filter(
      (id) => rendered.has(id) && current.has(id) && !exits.isLeaving(id),
    )
    const unseen = leaveIds.filter((id) => !rendered.has(id) && !exits.isLeaving(id))
    if (unseen.length > 0) {
      queryClient.setQueryData<ListData>(key, (data) => (data ? removeRows(data, unseen) : data))
    }
    if (animate.length === 0) return
    // Before the exit makes the rows inert, which would drop the focus
    moveFocusOff(animate)
    exits.leave(
      animate.map((id) => ({ id, row: current.get(id)! })),
      key,
    )
  }

  // Keyboard users go on from the new page's first row once it is in
  const [focusFirstRow, setFocusFirstRow] = createSignal(false)
  createEffect(() => {
    if (!focusFirstRow() || list.isPlaceholderData || list.isPending) return
    const first = ids()[0]
    setFocusFirstRow(false)
    const toggle = first
      ? rowElement(first)?.querySelector<HTMLElement>('[data-read-toggle]')
      : null
    ;(toggle ?? headingEl)?.focus({ preventScroll: true })
  })

  /**
   * Another page: rows still leaving this one are gone at once, the list's top scrolls into view
   * when it is above the screen, and a keyboard user's focus waits on the campaign heading (the
   * page button may go) until the new page's first row is there.
   */
  const goToPage = (target: number) => {
    const next = clampPage(target, pages())
    if (next === page()) return
    const active = document.activeElement
    const keyboard =
      active instanceof HTMLElement &&
      navEl?.contains(active) === true &&
      active.matches(':focus-visible')
    exits.finishAll()
    // New donations of newest are on page 1: the banner stays until that is where the reader goes
    if (props.view.sort !== 'newest' || next === 1) feed.clearNewCount()
    setPage(next)
    feed.announce(`Page ${next} of ${pages()}`)
    if (keyboard) {
      headingEl?.focus({ preventScroll: true })
      setFocusFirstRow(true)
    }
    if (listTopEl && listTopEl.getBoundingClientRect().top < 0) {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      listTopEl.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
    }
  }

  // Past the last page (its rows left, a teammate marked all read, a shorter list): the last one.
  // Only on the page's own data, not on the previous page shown meanwhile.
  createEffect(() => {
    const data = list.data
    if (!data || list.isPlaceholderData) return
    const last = pageCount(data.total, PAGE_SIZE)
    if (page() > last) untrack(() => goToPage(last))
  })

  // Rows that came back after a failed read mark play the enter animation
  const [backIds, setBackIds] = createSignal<ReadonlySet<string>>(new Set())
  const backTimers = new Set<ReturnType<typeof setTimeout>>()
  onCleanup(() => backTimers.forEach(clearTimeout))
  const markBack = (back: readonly string[]) => {
    if (back.length === 0) return
    setBackIds((prev) => new Set([...prev, ...back]))
    const timer = setTimeout(() => {
      backTimers.delete(timer)
      setBackIds((prev) => {
        const next = new Set(prev)
        back.forEach((id) => next.delete(id))
        return next
      })
    }, BACK_MS)
    backTimers.add(timer)
  }

  const [now, setNow] = createSignal(Date.now())
  const ticker = setInterval(() => setNow(Date.now()), 30_000)
  onCleanup(() => clearInterval(ticker))

  const isTeam = () =>
    (status()?.campaign?.kind ?? props.campaign.kind) === 'team'
  const currency = () => status()?.campaign?.currency ?? null
  const campaignName = () =>
    props.campaign.name ?? status()?.campaign?.name ?? 'Campaign'
  const tiltifyUrl = () => {
    const url = props.campaign.url
    return url && url.startsWith('https://') ? url : null
  }

  // Member campaigns seen in any loaded list (a filtered list only shows the chosen one)
  const seenMembers = new Map<string, string>()
  const members = createMemo((): [string, string][] | null => {
    if (!isTeam()) return null
    for (const row of rows()) {
      if (row.campaignId && row.memberCampaignName) {
        seenMembers.set(row.campaignId, row.memberCampaignName)
      }
    }
    return [...seenMembers].sort((a, b) => a[1].localeCompare(b[1]))
  })

  const [actionError, setActionError] = createSignal<string>()

  /**
   * Optimistic read marks: stop list fetches first (they would overwrite the change), keep a
   * snapshot for the rollback, and remember whether a fetch was stopped so it is redone after.
   * Unread-only lists lose the rows that became read (the one on screen with their exit).
   */
  const optimistic = async (
    fn: (data: ListData) => ListData,
    unmarked: readonly string[] = [],
  ) => {
    setActionError(undefined)
    const interrupted = queryClient.isFetching({ queryKey: listKey }) > 0
    await queryClient.cancelQueries({ queryKey: listKey })
    const snapshot = queryClient.getQueriesData<ListData>({ queryKey: listKey })
    feed.changeReads(fn, unmarked)
    return { snapshot, interrupted }
  }
  type Optimistic = Awaited<ReturnType<typeof optimistic>>
  const rollback = (error: unknown, context: Optimistic | undefined) => {
    setActionError(readerErrorMessage(error))
    for (const [key, data] of context?.snapshot ?? []) queryClient.setQueryData(key, data)
    void queryClient.invalidateQueries({ queryKey: listKey })
  }
  const redoInterrupted = (error: unknown, context: Optimistic | undefined) => {
    if (!error && context?.interrupted) {
      void queryClient.invalidateQueries({ queryKey: listKey })
    }
  }

  // One read toggle per row at a time, so quick read/unread clicks can't land out of order. Rows
  // "Mark all read" sent out count too, until the server has answered.
  const [pendingReads, setPendingReads] = createSignal<ReadonlySet<string>>(new Set())
  const setPending = (pendingIds: readonly string[], pending: boolean) => {
    if (pendingIds.length === 0) return
    setPendingReads((current) => {
      const next = new Set(current)
      for (const id of pendingIds) {
        if (pending) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  // Ended rows render again once the cache no longer has them, or once they belong in the list
  // again (marked unread by someone else). Own read marks wait for the server first, so a list
  // fetched before it had them can't flash them back.
  createEffect(() => {
    const gone = exits.gone()
    if (gone.size === 0) return
    const present = rowById()
    const pending = pendingReads()
    const filter = queryFilter()
    const settled = [...gone].filter((id) => {
      if (pending.has(id)) return false
      const row = present.get(id)
      return !row || matchesFilter(row, filter)
    })
    if (settled.length > 0) exits.release(settled)
  })

  /** A read change failed: exits are called back, rows that had left come back in. */
  const bringBack = (back: readonly string[]) => {
    const rendered = new Set(ids())
    exits.cancel(back)
    exits.release(back)
    markBack(back.filter((id) => !rendered.has(id)))
  }

  const markRead = useMutation(() =>
    api.markRead.mutationOptions({
      onMutate: (vars) => {
        setPending(vars.donationIds, true)
        feed.announce(vars.read ? 'Marked as read' : 'Marked as unread')
        return optimistic(
          (data) => applyRead(data, vars.donationIds, vars.read, OPTIMISTIC_READER, Date.now()),
          vars.read ? [] : vars.donationIds,
        )
      },
      onError: (error, vars, context) => {
        rollback(error, context)
        bringBack(vars.donationIds)
      },
      onSettled: (_data, error, vars, context) => {
        setPending(vars.donationIds, false)
        if (!error && vars.read) {
          // Read for good: a page fetched before the server had it doesn't bring them back
          feed.dropFromUnreadLists(vars.donationIds)
          // The unread-only page fills the gap now that the server has the marks (rows still
          // leaving do that when their exit ends)
          if (!props.view.showRead && !vars.donationIds.some((id) => exits.isLeaving(id))) {
            refetchShown()
          }
        }
        redoInterrupted(error, context)
      },
    }),
  )

  /** Ticked on a row: in the unread-only view it leaves right away, the server call runs alongside. */
  const toggleRead = (id: string, read: boolean) => {
    if (read && !props.view.showRead) leaveRows([id])
    markRead.mutate({ campaignId, donationIds: [id], read })
  }

  /** The rows the running "Mark all read" sent out of the list (back in if it fails). */
  let markAllLeaving: string[] = []
  const markAllRead = useMutation(() =>
    api.markAllRead.mutationOptions({
      onMutate: (vars) => {
        feed.announce('Marked all as read')
        return optimistic((data) => applyReadAll(data, vars.upTo, OPTIMISTIC_READER, Date.now()))
      },
      onError: (error, _vars, context) => {
        rollback(error, context)
        bringBack(markAllLeaving)
      },
      onSettled: (_data, error) => {
        setPending(markAllLeaving, false)
        markAllLeaving = []
        // Unread donations newer than the bound can be on other pages (another sort, more
        // pages): refetch before the list says there are none
        if (!error) {
          void queryClient.invalidateQueries({ queryKey: listKey })
          if (!props.view.showRead) setToFirstPage(true)
        }
      },
    }),
  )

  // After "Mark all read" in the unread-only view: back to page 1 once the marked rows have left
  const [toFirstPage, setToFirstPage] = createSignal(false)
  createEffect(() => {
    if (!toFirstPage() || exits.leaving().size > 0) return
    setToFirstPage(false)
    untrack(() => goToPage(1))
  })

  const unreadLoaded = () => rows().filter((row) => row.readBy === null).length
  // Up to the newest donation on screen, never "now": one that arrives meanwhile stays unread
  const markAllBound = () => newestCompletedAt(rows())
  const [confirmOpen, setConfirmOpen] = createSignal(false)
  // It marks everything up to that time, not only what is shown: ask whenever that differs
  const markAllNeedsConfirm = () =>
    activeFilters() > 0 ||
    props.view.sort !== 'newest' ||
    total() > rows().length ||
    unreadLoaded() > CONFIRM_MARK_ALL
  const markAllDisabled = () => !markAllBound() || markAllRead.isPending
  const onMarkAll = () => {
    if (markAllDisabled()) return
    if (markAllNeedsConfirm()) setConfirmOpen(true)
    else doMarkAll()
  }
  // In the unread-only view the marked rows leave together, in one exit
  const doMarkAll = () => {
    setConfirmOpen(false)
    const upTo = markAllBound()
    if (!upTo || markAllRead.isPending) return
    if (!props.view.showRead) {
      markAllLeaving = readAllIds(rows(), upTo)
      setPending(markAllLeaving, true)
      leaveRows(markAllLeaving)
    }
    markAllRead.mutate({ campaignId, upTo })
  }

  // The new donations: page 1 of newest, else this page again (the rows stay until it is in)
  const showNew = () => {
    feed.clearNewCount()
    if (props.view.sort === 'newest' && page() !== 1) goToPage(1)
    else refetchShown()
  }

  const [filtersOpen, setFiltersOpen] = createSignal(
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches,
  )
  // The visitor's filters (the read toggle isn't one)
  const activeFilters = () => countFilters(props.view.filter)
  const toggleShowRead = () =>
    props.onViewChange({ ...props.view, showRead: !props.view.showRead })

  const blocked = () =>
    feed.connection() === 'forbidden' ||
    feed.connection() === 'refused' ||
    errorCode(list.error) === 'FORBIDDEN' ||
    errorCode(feed.status.error) === 'FORBIDDEN'

  return (
    <div class="flex min-w-0 flex-col gap-3">
      <p class="sr-only" aria-live="polite">
        {feed.announcement()}
      </p>

      <section class={panelClass(props.mode, 'flex flex-col gap-3')} aria-label="Campaign">
        {/* The filters chevron stays top right; the title and links share the rest and wrap */}
        <div class="flex items-start gap-2">
          <div class="flex min-w-0 flex-1 flex-wrap items-start gap-2">
            <div class="min-w-0 flex-1">
              {/* Focus lands here when the last focused row leaves the list */}
              <h2
                ref={headingEl}
                tabindex="-1"
                class="text-lg font-semibold break-words outline-none"
              >
                {campaignName()}
              </h2>
              <div class="mt-1 flex flex-wrap items-center gap-2">
                <Show when={isTeam()}>
                  <Chip size="sm" tone="accent">
                    Team campaign
                  </Chip>
                </Show>
                <StatusPill status={status()} connection={feed.connection()} />
              </div>
            </div>
            <Show when={tiltifyUrl()}>
              {(url) => (
                <Button
                  size="sm"
                  variant="ghost"
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Tiltify
                  <FaSolidArrowUpRightFromSquare class="size-3" aria-hidden="true" />
                  <span class="sr-only">(opens in a new tab)</span>
                </Button>
              )}
            </Show>
            {/* A plain link: same tab on click, a new tab with a middle or modifier click */}
            <Show when={props.focusedViewLink && !blocked()}>
              <Button
                size="sm"
                variant="ghost"
                href={`/dashboard/donations/${encodeURIComponent(campaignId)}`}
                aria-label="Open focused view"
              >
                <FaSolidExpand class="size-3" aria-hidden="true" />
                Focused view
              </Button>
            </Show>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            {props.headerActions}
            <Show when={!blocked()}>
              <IconButton
                variant="ghost"
                class="relative"
                aria-label={
                  activeFilters() > 0 ? `Filters, ${activeFilters()} active` : 'Filters'
                }
                aria-expanded={filtersOpen()}
                aria-controls={`filters-${campaignId}`}
                onClick={() => setFiltersOpen((open) => !open)}
              >
                {/* Turns over while the filters are open; reduced motion: it just flips */}
                <FaSolidChevronDown
                  class={cn(
                    'size-3.5 transition-transform duration-200 ease-(--ease-out-strong) motion-reduce:transition-none',
                    filtersOpen() && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
                <Show when={activeFilters() > 0}>
                  <span
                    aria-hidden="true"
                    class="bg-accent absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-xxs leading-none font-semibold text-white tabular-nums"
                  >
                    {activeFilters()}
                  </span>
                </Show>
              </IconButton>
            </Show>
          </div>
        </div>

        <Show when={!blocked()}>
          <div class="flex flex-wrap items-end gap-2">
            <Select
              label="Sort"
              size="sm"
              options={SORTS}
              value={props.view.sort}
              onChange={(sort) => props.onViewChange({ ...props.view, sort })}
              format={(sort) => SORT_LABELS[sort]}
            />
            <Button
              size="sm"
              variant={props.view.showRead ? 'secondary' : 'ghost'}
              aria-pressed={props.view.showRead}
              onClick={toggleShowRead}
            >
              <FaSolidEye class="size-3" aria-hidden="true" />
              Show read<span class="sr-only"> donations</span>
            </Button>
            {/* aria-disabled, not disabled: focus stays on it while the marked rows leave */}
            <Button
              size="sm"
              variant="ghost"
              class="ml-auto"
              aria-disabled={markAllDisabled() || undefined}
              onClick={onMarkAll}
            >
              <FaSolidCheckDouble class="size-3" aria-hidden="true" />
              Mark all read
            </Button>
          </div>

          <div id={`filters-${campaignId}`} class={cn(!filtersOpen() && 'hidden')}>
            <div class="border-line border-t pt-3">
              <DonationFilters
                view={props.view}
                onChange={props.onViewChange}
                currency={currency()}
                members={members()}
              />
            </div>
          </div>
        </Show>
      </section>

      <Switch>
        <Match when={feed.connection() === 'refused'}>
          <Alert tone="danger">You no longer have access to this campaign.</Alert>
        </Match>
        <Match when={blocked()}>
          <Alert tone="danger">You can't open this campaign.</Alert>
        </Match>
        <Match when={true}>
          <Show when={feed.connection() === 'unavailable'}>
            <Alert tone="warning" role="status">
              Tiltify isn't answering, try again in a minute. Retrying by itself.
            </Alert>
          </Show>
          <Show when={actionError()}>
            <Alert tone="danger">{actionError()}</Alert>
          </Show>

          <Show when={feed.newCount() > 0}>
            <Button variant="accent" size="sm" class="self-center" onClick={showNew}>
              <FaSolidArrowUp class="size-3" aria-hidden="true" />
              {plural(feed.newCount(), 'new donation', 'new donations')} · show
            </Button>
          </Show>

          <Switch>
            <Match when={list.isPending}>
              <div class={panelClass(props.mode, 'flex flex-col gap-2')}>
                <Skeleton class="h-16 w-full" />
                <Skeleton class="h-16 w-full" />
                <Skeleton class="h-16 w-full" />
              </div>
            </Match>
            <Match when={list.isError && !list.data}>
              <Alert
                tone="warning"
                action={
                  <Button size="sm" variant="ghost" onClick={() => void list.refetch()}>
                    Try again
                  </Button>
                }
              >
                {readerErrorMessage(list.error)}
              </Alert>
            </Match>
            <Match when={ids().length === 0}>
              <div class={panelClass(props.mode, 'motion-safe:animate-fade-in')}>
                <Switch
                  fallback={
                    <EmptyState
                      icon={<FaSolidHandHoldingHeart aria-hidden="true" />}
                      title="No donations yet"
                    >
                      New donations show up here as they come in.
                    </EmptyState>
                  }
                >
                  <Match when={activeFilters() > 0}>
                    <EmptyState title="No donations match these filters">
                      Change or clear the filters to see more.
                      <Show when={!props.view.showRead}>
                        {' '}Read donations are hidden while “Show read” is off.
                      </Show>
                    </EmptyState>
                  </Match>
                  <Match when={status()?.state === 'backfilling'}>
                    <EmptyState title="Loading the donation history">
                      Earlier donations are being fetched from Tiltify. They show up here in a
                      moment.
                    </EmptyState>
                  </Match>
                  <Match when={!props.view.showRead && (status()?.stored ?? 0) > 0}>
                    <EmptyState
                      icon={<FaSolidCheckDouble aria-hidden="true" />}
                      title="All caught up"
                    >
                      New donations show up here as they come in. Read ones are hidden, turn on
                      “Show read” to see them again.
                    </EmptyState>
                  </Match>
                </Switch>
              </div>
            </Match>
            <Match when={true}>
              <div
                ref={listTopEl}
                class={panelClass(props.mode, 'flex scroll-mt-3 flex-col gap-3')}
              >
                {/* No gap: each row carries its spacing (-mb-2 takes the last one back) */}
                <ol
                  ref={listEl}
                  aria-label="Donations"
                  class={cn(
                    '-mb-2 flex flex-col transition-opacity',
                    list.isPlaceholderData && 'opacity-60',
                  )}
                >
                  <For each={ids()}>
                    {(id) => (
                      <Show when={rowOf(id)}>
                        {(row) => (
                          <DonationRowItem
                            row={row()}
                            showMember={isTeam()}
                            now={now()}
                            fresh={feed.freshIds().has(id) || backIds().has(id)}
                            leaving={exits.leaving().has(id)}
                            readPending={pendingReads().has(id)}
                            onToggleRead={(read) => toggleRead(id, read)}
                          />
                        )}
                      </Show>
                    )}
                  </For>
                </ol>
                <Show when={list.isRefetchError}>
                  <p class="text-danger-text text-sm font-semibold">
                    {readerErrorMessage(list.error)}
                  </p>
                </Show>
                {/* Nothing when everything fits on one page */}
                <Show when={pages() > 1}>
                  <Pagination
                    ref={(el) => (navEl = el)}
                    page={page()}
                    pageCount={pages()}
                    range={rangeText(page(), PAGE_SIZE, total())}
                    onPage={goToPage}
                  />
                </Show>
              </div>
            </Match>
          </Switch>
        </Match>
      </Switch>

      <Dialog
        open={confirmOpen()}
        onOpenChange={setConfirmOpen}
        title="Mark all as read?"
        size="sm"
        footer={
          <>
            <Button size="sm" variant="ghost" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" onClick={doMarkAll}>
              Mark all read
            </Button>
          </>
        }
      >
        <p class="text-sm">
          This marks every donation up to {markAllBound() ? formatAbsolute(markAllBound()!) : 'now'}{' '}
          as read, for everyone reading this campaign. That includes donations the current filters
          or sort don't show, and{' '}
          {plural(unreadLoaded(), 'unread donation', 'unread donations')} on screen.
        </p>
      </Dialog>
    </div>
  )
}
