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
  FaSolidChartSimple,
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
import { Segmented } from '../../ui/Form'
import { Chip, LiveBadge } from '../../ui/Labels'
import { Select } from '../../ui/Select'
import { Alert, EmptyState, Skeleton, Spinner } from '../../ui/Status'
import { cn } from '../../ui/cn'
import type { SelectedCampaign } from './CampaignSwitcher.tsx'
import { DonationFilters } from './DonationFilters.tsx'
import { DonationOverview } from './DonationOverview.tsx'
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
  formatAmount,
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
import {
  allSlot,
  isTypingTarget,
  isUndoShortcut,
  oneSlot,
  settleAll,
  settleOne,
  UNDO_HINT,
  type UndoSlot,
} from './undo.ts'
import { UndoBar } from './UndoBar.tsx'
import { type Connection, useDonationFeed } from './useDonationFeed.ts'
import {
  countFilters,
  listFilter,
  PAGE_SIZES,
  type ReaderView,
  showsPageSize,
  SORT_LABELS,
  SORTS,
  toPageSize,
} from './view.ts'

const PAGE_SIZE_OPTIONS = PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))
/** "Mark all read" confirms above this many unread rows on the page. */
const CONFIRM_MARK_ALL = 20
/** Reader id for optimistic marks; the broadcast brings the real one. */
const OPTIMISTIC_READER = 0
/** Enter-animation time for a row that came back (failed read mark). */
const BACK_MS = 1_000
/** How long an undo waits for its rows to reappear (animation, focus) before giving up. */
const RETURN_WAIT_MS = 8_000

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
  /** Show a link to the focused view (`/dashboard/donations/<id>`). */
  focusedViewLink?: boolean
  /** Top-right controls before the filters chevron (e.g. the focused view's theme menu). */
  headerActions?: JSX.Element
}

/** One campaign's reader: status, sort, filters and the live list. */
export const DonationReaderPanel: Component<DonationReaderPanelProps> = (props) => {
  // Keyed by campaign: a new campaign mounts a new panel (and socket)
  const campaignId = props.campaign.id
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  const listKey = api.list.key({ type: 'query', input: { campaignId } })

  // Unread only unless "Show read donations" is on
  const queryFilter = createMemo(() => listFilter(props.view), undefined, {
    equals: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  })

  const pageSize = () => props.view.pageSize

  // Page 1 again on another sort, filter, page size or "Show read". Derived rather than reset by an
  // effect, so the old page number is never fetched for the new view.
  const viewSig = createMemo(() =>
    JSON.stringify([props.view.sort, queryFilter(), props.view.pageSize]),
  )
  const [pageState, setPageState] = createSignal({ sig: '', page: 1 })
  const page = () => (pageState().sig === viewSig() ? pageState().page : 1)
  const setPage = (next: number) => setPageState({ sig: viewSig(), page: next })

  let listEl: HTMLOListElement | undefined
  let headingEl: HTMLHeadingElement | undefined
  /** Scrolled into view on a page change. */
  let listTopEl: HTMLDivElement | undefined
  let navEl: HTMLElement | undefined
  const rowElement = (id: string) =>
    listEl?.querySelector<HTMLElement>(`[data-donation-id="${CSS.escape(id)}"]`) ?? null

  /**
   * Drops rows whose exit ended from their page, then the shown page refetches to fill the gap, unless
   * an own read mark is pending (the server may not have it; markRead's answer refetches instead).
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
    // Pages that never held the rows shifted too: stale, so they reload when opened
    void queryClient.invalidateQueries({
      queryKey: listKey,
      refetchType: 'none',
      predicate: (query) => !byKey.has(hashKey(query.queryKey)) && hashKey(query.queryKey) !== shownHash,
    })
  }

  // Rows leaving the shown list (read in the unread-only view, or edited out)
  const exits = createRowExits<DonationRow>({ element: rowElement, onEnd: dropEnded })

  const feed = useDonationFeed({
    campaignId,
    activeView: () => ({ sort: props.view.sort, filter: queryFilter(), page: page() }),
    overviewShown: () => props.view.showOverview,
    exits: {
      shows: (key) => showsList(key),
      leave: (ids) => leaveRows(ids),
      stay: (ids) => exits.cancel(ids),
    },
  })
  const status = () => feed.status.data

  // The previous page stays on screen, dimmed, until the next one is in
  const listOptions = () =>
    api.list.queryOptions({
      input: {
        campaignId,
        query: {
          sort: props.view.sort,
          filter: queryFilter(),
          offset: (page() - 1) * pageSize(),
          limit: pageSize(),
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
  const pages = () => pageCount(total(), pageSize())
  // Refetches the shown page; other cached pages go stale (their rows/total moved too)
  const refetchShown = () => {
    void queryClient.invalidateQueries({ queryKey: listKey, refetchType: 'none' })
    void queryClient.invalidateQueries({ queryKey: listOptions().queryKey, exact: true })
  }

  // View change: the "new donations" banner belonged to the old list; leaving rows may belong to
  // the new one ("Show read" on), so they come back and drop out of the old list
  createEffect(
    on(
      () => [props.view.sort, queryFilter(), props.view.pageSize],
      () => {
        feed.clearNewCount()
        // Already page 1 by derivation; recorded so returning to the old view starts there too
        setPage(1)
        dropEnded(exits.stopAll())
        exits.release([...exits.gone()])
      },
      { defer: true },
    ),
  )

  /** This key's list is on screen (not as a placeholder for another). */
  const showsList = (key: QueryKey) =>
    !list.isPlaceholderData && hashKey(key) === hashKey(listOptions().queryKey)

  const rows = createMemo(() => (list.data as ListData | undefined)?.items ?? [])
  const rowById = createMemo(() => new Map(rows().map((row) => [row.id, row])))
  // By id, so read marks and edits update rows in place (focus and state stay). Leaving rows stay
  // until their exit ends, even if a refetch dropped them; ended ones skipped until the cache catches up
  const ids = createMemo<string[]>((prev) => {
    const gone = exits.gone()
    const current = rows()
      .map((row) => row.id)
      .filter((id) => !gone.has(id))
    return holdLeaving(prev, current, exits.leaving())
  }, [])
  const rowOf = (id: string) => rowById().get(id) ?? exits.heldRow(id)

  // Focus leaves a leaving row for the next row's toggle (else previous, else heading), not <body>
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

  // Shown-list rows that no longer belong: rendered ones exit (dropped when it ends), the rest now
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
    // Before the exit makes the rows inert (which drops focus)
    moveFocusOff(animate)
    exits.leave(
      animate.map((id) => ({ id, row: current.get(id)! })),
      key,
    )
  }

  // Keyboard users continue from the new page's first row once it is in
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
   * Leaving rows finish at once; the list top scrolls into view if above the screen; keyboard focus
   * waits on the heading (the page button may go) until the new first row is in.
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
    // Newest's new donations are on page 1: keep the banner until the reader goes there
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

  // Back to page 1 (derived); leaving rows finish at once
  const changePageSize = (next: ReaderView['pageSize']) => {
    if (next === pageSize()) return
    exits.finishAll()
    props.onViewChange({ ...props.view, pageSize: next })
    feed.announce(`${next} per page`)
  }

  // Past the last page (rows left, all marked read, shorter list): go to the last. Only on the
  // page's own data, not the placeholder.
  createEffect(() => {
    const data = list.data
    if (!data || list.isPlaceholderData) return
    const last = pageCount(data.total, pageSize())
    if (page() > last) untrack(() => goToPage(last))
  })

  // Rows back after a failed read mark play the enter animation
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

  /**
   * Rows an undo brings back. Once one is on the page again, those that had left animate in and, if
   * asked and focus hasn't moved, its tick gets focus. Given up after RETURN_WAIT_MS (another page).
   */
  type Returning = {
    ids: ReadonlySet<string>
    /** Off the page or leaving when the undo started: animate back in. */
    animate: ReadonlySet<string>
    focus: boolean
    /** Focus when the undo started. */
    focusFrom: Element | null
  }
  const [returning, setReturning] = createSignal<Returning | null>(null)
  let returnTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(returnTimer))
  const awaitReturn = (back: readonly string[], focus: boolean) => {
    clearTimeout(returnTimer)
    if (back.length === 0) {
      setReturning(null)
      return
    }
    const rendered = new Set(ids())
    const leaving = exits.leaving()
    setReturning({
      ids: new Set(back),
      animate: new Set(back.filter((id) => !rendered.has(id) || leaving.has(id))),
      focus,
      focusFrom: document.activeElement,
    })
    returnTimer = setTimeout(() => setReturning(null), RETURN_WAIT_MS)
  }
  createEffect(() => {
    const r = returning()
    if (!r || list.isPlaceholderData) return
    const leaving = exits.leaving()
    const shown = ids().filter((id) => r.ids.has(id) && !leaving.has(id) && rowById().has(id))
    if (shown.length === 0) return
    clearTimeout(returnTimer)
    setReturning(null)
    untrack(() => {
      markBack(shown.filter((id) => r.animate.has(id)))
      const active = document.activeElement
      const unmoved = active === r.focusFrom || active === null || active === document.body
      if (!r.focus || !unmoved) return
      rowElement(shown[0])?.querySelector<HTMLElement>('[data-read-toggle]')?.focus()
    })
  })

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

  // Members seen in any loaded list (a filtered list only shows the chosen one)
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
   * Cancels list fetches (they'd overwrite the change), snapshots for rollback and remembers an
   * interrupted fetch to redo after.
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

  // One read toggle per row at a time, so quick clicks can't land out of order. Includes rows
  // "Mark all read" sent out, until the server answers.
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

  // Ended rows render again once the cache drops them or they match again (unread by someone else).
  // Own marks wait for the server, so a list fetched before it had them can't flash them back.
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

  /** Failed read change: cancel exits; rows that had left animate back in. */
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
        const undoing = !vars.read && vars.donationIds.some((id) => undoingIds.has(id))
        feed.announce(
          undoing ? 'Undone' : vars.read ? `Marked as read. ${UNDO_HINT}` : 'Marked as unread',
        )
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
        feed.refreshOverview()
        if (vars.read && vars.donationIds.length === 1) settleOneMark(vars.donationIds[0], !error)
        let undone = false
        for (const id of vars.donationIds) if (undoingIds.delete(id)) undone = true
        // Undo unmark: the shown page may have refetched before the server had it
        if (undone && !error) refetchShown()
        if (undone && error) setReturning(null)
        if (!error && vars.read) {
          // Read for good: a page fetched before the server had it can't bring them back
          feed.dropFromUnreadLists(vars.donationIds)
          // Server has the marks: the unread-only page fills the gap (leaving rows: when exit ends)
          if (!props.view.showRead && !vars.donationIds.some((id) => exits.isLeaving(id))) {
            refetchShown()
          }
        }
        redoInterrupted(error, context)
      },
    }),
  )

  // Unread-only view: a ticked row leaves at once, the call runs alongside. Read marks can be undone,
  // unticks can't
  const toggleRead = (id: string, read: boolean) => {
    const row = rowOf(id)
    if (read && row) {
      offerUndo(oneSlot(++undoSeq, id, `${formatAmount(row.amountMinor, row.currency)} from ${row.donorName}`))
    } else if (!read) {
      // Unread again by hand: nothing to undo
      setUndo((slot) => (slot?.kind === 'one' && slot.id === id ? null : slot))
    }
    if (read && !props.view.showRead) leaveRows([id])
    markRead.mutate({ campaignId, donationIds: [id], read })
  }

  /** Rows the running "Mark all read" sent out of the list (back in if it fails). */
  let markAllLeaving: string[] = []
  const markAllRead = useMutation(() =>
    api.markAllRead.mutationOptions({
      onMutate: (vars) => {
        feed.announce(`Marked all as read. ${UNDO_HINT}`)
        return optimistic((data) => applyReadAll(data, vars.upTo, OPTIMISTIC_READER, Date.now()))
      },
      onError: (error, _vars, context) => {
        rollback(error, context)
        bringBack(markAllLeaving)
      },
      onSettled: (data, error) => {
        feed.refreshOverview()
        setPending(markAllLeaving, false)
        markAllLeaving = []
        settleAllMark(markAllSeq, error ? null : (data ?? null))
        // Unread rows newer than the bound may be on other pages: refetch before showing none
        if (!error) {
          void queryClient.invalidateQueries({ queryKey: listKey })
          if (!props.view.showRead) setToFirstPage(true)
        }
      },
    }),
  )

  // After "Mark all read" in unread-only view: back to page 1 once the marked rows have left
  const [toFirstPage, setToFirstPage] = createSignal(false)
  createEffect(() => {
    if (!toFirstPage() || exits.leaving().size > 0) return
    setToFirstPage(false)
    untrack(() => goToPage(1))
  })

  const unreadLoaded = () => rows().filter((row) => row.readBy === null).length
  // Newest row on screen, never "now": one arriving meanwhile stays unread
  const markAllBound = () => newestCompletedAt(rows())
  const [confirmOpen, setConfirmOpen] = createSignal(false)
  // Marks everything up to that time, not only what is shown: confirm whenever that differs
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
  // Unread-only view: the marked rows leave together, in one exit
  const doMarkAll = () => {
    setConfirmOpen(false)
    const upTo = markAllBound()
    if (!upTo || markAllRead.isPending) return
    const marking = readAllIds(rows(), upTo)
    markAllSeq = ++undoSeq
    // On-screen count until the server says how many it marked
    offerUndo(allSlot(markAllSeq, marking.length, props.view.showRead ? [] : marking))
    if (!props.view.showRead) {
      markAllLeaving = marking
      setPending(markAllLeaving, true)
      leaveRows(markAllLeaving)
    }
    markAllRead.mutate({ campaignId, upTo })
  }

  // Undo: one slot, the last own "mark as read" or "Mark all read"

  const [undo, setUndo] = createSignal<UndoSlot | null>(null)
  let undoSeq = 0
  /** Slot seq of the running "Mark all read". */
  let markAllSeq = 0
  /** Undo pressed before the server had the mark: sent once it has (or dropped). */
  let queuedUndo: UndoSlot | null = null
  /** Rows an undo is unmarking (for its announcement and the refetch after). */
  const undoingIds = new Set<string>()
  let barEl: HTMLDivElement | undefined

  /** The bar appears without taking focus (the mark is announced). */
  const offerUndo = (slot: UndoSlot) => setUndo(slot)

  /** Focus in the closing bar moves to the campaign heading. */
  const keepFocusOffBar = () => {
    if (barEl?.contains(document.activeElement)) headingEl?.focus({ preventScroll: true })
  }
  const dismissUndo = () => {
    keepFocusOffBar()
    setUndo(null)
  }

  const undoMarkAll = useMutation(() =>
    api.undoMarkAllRead.mutationOptions({
      onMutate: () => setActionError(undefined),
      onSuccess: () => {
        feed.announce('Undone')
        feed.refreshOverview()
        // Broadcasts bring the rows back too, but event-driven list refreshes are throttled
        void queryClient.invalidateQueries({ queryKey: listKey })
      },
      onError: (error) => {
        setReturning(null)
        setActionError(
          errorCode(error) === 'NOT_FOUND' ? 'Nothing to undo any more' : readerErrorMessage(error),
        )
      },
    }),
  )

  const sendUndo = (slot: UndoSlot) => {
    if (slot.kind === 'one') {
      undoingIds.add(slot.id)
      markRead.mutate({ campaignId, donationIds: [slot.id], read: false })
    } else if (slot.token) {
      undoMarkAll.mutate({ campaignId, token: slot.token })
    }
  }

  /**
   * Button or Ctrl+Z. The bar goes first so a second press can't resend; a mark still in flight is
   * undone once the server has it.
   */
  const runUndo = () => {
    const slot = untrack(undo)
    if (!slot) return
    const inBar = barEl?.contains(document.activeElement) === true
    keepFocusOffBar()
    setUndo(null)
    if (slot.kind === 'one') awaitReturn([slot.id], true)
    else awaitReturn(slot.leftIds, inBar)
    if (slot.settled) sendUndo(slot)
    else queuedUndo = slot
  }

  /** Single mark settled: the slot becomes undoable, or goes (failed). */
  const settleOneMark = (id: string, ok: boolean) => {
    setUndo((slot) => settleOne(slot, id, ok))
    const queued = queuedUndo
    if (queued?.kind !== 'one' || queued.id !== id) return
    queuedUndo = null
    // After this mutation's own callbacks
    if (ok) queueMicrotask(() => sendUndo({ ...queued, settled: true }))
  }

  /** "Mark all read" settled (`result` null: failed): the slot gets its token, or goes. */
  const settleAllMark = (seq: number, result: { updated: number; undoToken: string | null } | null) => {
    const failed = { updated: 0, undoToken: null }
    setUndo((slot) => settleAll(slot, seq, result ?? failed))
    const queued = queuedUndo
    if (queued?.kind !== 'all' || queued.seq !== seq) return
    queuedUndo = null
    const ready = settleAll(queued, seq, result ?? failed)
    if (ready) queueMicrotask(() => sendUndo(ready))
    else setReturning(null)
  }

  // Ctrl/Cmd+Z while the bar is up, unless in a text field (its own undo) or the confirm dialog is open
  if (typeof window !== 'undefined') {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!undo() || confirmOpen() || event.defaultPrevented || !isUndoShortcut(event)) return
      if (isTypingTarget(event.target instanceof HTMLElement ? event.target : null)) return
      event.preventDefault()
      runUndo()
    }
    window.addEventListener('keydown', onKeyDown)
    onCleanup(() => window.removeEventListener('keydown', onKeyDown))
  }

  // Page 1 of newest, else refetch this page (rows stay until it is in)
  const showNew = () => {
    feed.clearNewCount()
    if (props.view.sort === 'newest' && page() !== 1) goToPage(1)
    else refetchShown()
  }

  const [filtersOpen, setFiltersOpen] = createSignal(
    typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches,
  )
  // The read toggle doesn't count
  const activeFilters = () => countFilters(props.view.filter)
  const toggleShowRead = () =>
    props.onViewChange({ ...props.view, showRead: !props.view.showRead })
  const toggleOverview = () =>
    props.onViewChange({ ...props.view, showOverview: !props.view.showOverview })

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
        {/* Filters chevron stays top right; title and links share the rest and wrap */}
        <div class="flex items-start gap-2">
          <div class="flex min-w-0 flex-1 flex-wrap items-start gap-2">
            <div class="min-w-0 flex-1">
              {/* Focus lands here when the last focused row leaves */}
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
            {/* Plain link: same tab on click, new tab on middle/modifier click */}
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
                {/* Turns over while filters are open; reduced motion: just flips */}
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
            {/* Pressed = the overview is shown (saved with the view) */}
            <Button
              size="sm"
              variant={props.view.showOverview ? 'secondary' : 'ghost'}
              aria-pressed={props.view.showOverview}
              aria-controls={`overview-${campaignId}`}
              onClick={toggleOverview}
            >
              <FaSolidChartSimple class="size-3" aria-hidden="true" />
              Overview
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
          <Show when={props.view.showOverview}>
            <DonationOverview
              id={`overview-${campaignId}`}
              mode={props.mode}
              overview={feed.overview.data}
              now={now()}
            />
          </Show>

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
            <Match when={list.isError && !list.data && !list.isPending}>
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
            <Match when={true}>
              {/* No gap: the undo bar carries its own spacing, so it opens/closes without rows jumping */}
              <div ref={listTopEl} class={panelClass(props.mode, 'flex scroll-mt-3 flex-col')}>
                {/* Above the first row; stays through "All caught up" */}
                <UndoBar
                  ref={(el) => (barEl = el)}
                  slot={undo()}
                  onUndo={runUndo}
                  onDismiss={dismissUndo}
                  onTimeout={() => setUndo(null)}
                />
                <Switch>
                  <Match when={list.isPending}>
                    <div class="flex flex-col gap-2">
                      <Skeleton class="h-16 w-full" />
                      <Skeleton class="h-16 w-full" />
                      <Skeleton class="h-16 w-full" />
                    </div>
                  </Match>
                  <Match when={ids().length === 0}>
                    <div class="motion-safe:animate-fade-in">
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
                    <div class="flex flex-col gap-3">
                      {/* No gap: rows carry their spacing (-mb-2 undoes the last one's) */}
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
                      {/* Up to 10 donations: no footer. Page buttons only with more than one page;
                          range and "Per page" stay (to pick a bigger size again) */}
                      <Show when={showsPageSize(total())}>
                        <div class="flex flex-col items-center gap-1.5 pt-1">
                          <Show when={pages() > 1}>
                            <Pagination
                              ref={(el) => (navEl = el)}
                              page={page()}
                              pageCount={pages()}
                              onPage={goToPage}
                            />
                          </Show>
                          <div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5">
                            <p class="text-fg-muted text-xs tabular-nums">
                              {rangeText(page(), pageSize(), total())}
                            </p>
                            <div class="flex items-center gap-2">
                              <span class="text-fg-muted text-xs" aria-hidden="true">
                                Per page
                              </span>
                              <Segmented
                                size="sm"
                                label="Per page"
                                options={PAGE_SIZE_OPTIONS}
                                value={String(pageSize())}
                                onChange={(value) => changePageSize(toPageSize(value))}
                              />
                            </div>
                          </div>
                        </div>
                      </Show>
                    </div>
                  </Match>
                </Switch>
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
