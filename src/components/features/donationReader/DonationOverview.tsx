import { type Component, For, type JSX, Show } from 'solid-js'
import type {
  DonationReaderMatch,
  DonationReaderOverview,
} from '../../../lib/schema/donationReader.ts'
import { Skeleton } from '../../ui/Status'
import { formatAbsolute, formatAmount, formatRelative } from './format.ts'
import { panelClass, type ReaderMode } from './panel.ts'

const NUMBER = new Intl.NumberFormat('en-GB')

type Overview = DonationReaderOverview

/** A sum in the campaign currency; "—" until the campaign (its currency) is loaded. */
const Money: Component<{ minor: number; currency: string | null; partial?: boolean; estimated?: boolean }> = (
  props,
) => (
  <Show when={props.currency} fallback="—">
    {(currency) => (
      <>
        <Show when={props.partial}>
          <span class="text-fg-muted text-xs font-normal">at least </span>
        </Show>
        <Show when={props.estimated}>
          <span
            class="text-fg-muted font-normal"
            title="Some amounts were converted without an exchange rate"
          >
            ≈{' '}
          </span>
          <span class="sr-only">about </span>
        </Show>
        {formatAmount(props.minor, currency())}
      </>
    )}
  </Show>
)

type Stat = {
  label: string
  value: (o: Overview) => JSX.Element
  /** A second, smaller line under the value (a second `<dd>`); none when it returns null. */
  note?: (o: Overview) => string | null
}

const raised: Stat = {
  label: 'Raised',
  // Like the Tiltify page: donations plus matched money not booked as a donation yet
  value: (o) => (
    <Money
      minor={o.raisedMinor}
      currency={o.currency}
      partial={o.raisedPartial}
      estimated={o.raisedEstimated}
    />
  ),
  note: (o) =>
    o.matchedMinor > 0 && o.currency
      ? `incl. ${formatAmount(o.matchedMinor, o.currency)} matched`
      : null,
}

/** Related figures together: a column each from `sm`, a row each below. */
const GROUPS: Stat[][] = [
  [raised, { label: 'Donations', value: (o) => NUMBER.format(o.total) }],
  [
    {
      label: 'Raised, last 12 hours',
      value: (o) => (
        <Money minor={o.raised12hMinor} currency={o.currency} estimated={o.raisedEstimated} />
      ),
    },
    { label: 'Donations, last 12 hours', value: (o) => NUMBER.format(o.last12h) },
  ],
  [
    { label: 'Read', value: (o) => NUMBER.format(o.read) },
    { label: 'Unread', value: (o) => NUMBER.format(o.unread) },
  ],
]

const MatchItem: Component<{ match: DonationReaderMatch; now: number }> = (props) => {
  const percent = () =>
    props.match.pledgedMinor > 0
      ? Math.min(100, (props.match.matchedMinor / props.match.pledgedMinor) * 100)
      : 0
  return (
    <li class="flex flex-col gap-1">
      <div class="flex flex-wrap items-baseline justify-between gap-x-3">
        <span class="min-w-0 text-sm font-semibold break-words">{props.match.matchedBy}</span>
        <Show when={props.match.endsAt}>
          {(end) => (
            <span class="text-fg-muted text-xs" title={formatAbsolute(end())}>
              ends {formatRelative(end(), props.now)}
            </span>
          )}
        </Show>
      </div>
      <div class="bg-tint h-1.5 overflow-hidden rounded-full" aria-hidden="true">
        <div class="bg-accent h-full rounded-full" style={{ width: `${percent()}%` }} />
      </div>
      <p class="text-fg-muted text-xs tabular-nums">
        {formatAmount(props.match.matchedMinor, props.match.currency)} of{' '}
        {formatAmount(props.match.pledgedMinor, props.match.currency)} matched
      </p>
    </li>
  )
}

/**
 * Whole-campaign figures (filters don't apply) and the active donation matches, kept current by
 * the feed (socket, own marks, 30 s poll). Not a live region, so it doesn't talk over the
 * announcements.
 */
export const DonationOverview: Component<{
  /** For the toggle's aria-controls. */
  id?: string
  mode: ReaderMode
  overview: Overview | undefined
  /** The panel's clock (match deadlines). */
  now: number
}> = (props) => (
  <section id={props.id} class={panelClass(props.mode, 'flex flex-col gap-3')} aria-label="Overview">
    <div class="grid gap-3 sm:grid-cols-3">
      <For each={GROUPS}>
        {(group) => (
          // From sm, a subgrid of the two rows: a note under one value doesn't push the
          // others' second row out of line
          <dl class="grid grid-cols-2 gap-3 sm:row-span-2 sm:grid-cols-1 sm:grid-rows-subgrid">
            <For each={group}>
              {(stat) => (
                <div class="min-w-0">
                  <dt class="text-fg-muted text-xs">{stat.label}</dt>
                  <dd class="text-lg font-semibold tabular-nums">
                    <Show
                      when={props.overview}
                      fallback={
                        <>
                          <Skeleton class="mt-1 h-6 w-12" />
                          <span class="sr-only">Loading</span>
                        </>
                      }
                    >
                      {/* JSX, not a bare value: Show runs this once; braces keep it reactive */}
                      {(overview) => <>{stat.value(overview())}</>}
                    </Show>
                  </dd>
                  <Show when={props.overview && stat.note?.(props.overview)}>
                    {(note) => <dd class="text-fg-muted text-xs tabular-nums">{note()}</dd>}
                  </Show>
                </div>
              )}
            </For>
          </dl>
        )}
      </For>
    </div>
    <Show when={props.overview}>
      {(overview) => (
        <div class="border-line border-t pt-3">
          <h3 class="text-fg-muted text-xs">Donation matches</h3>
          <Show
            when={overview().matches.length > 0}
            fallback={<p class="text-fg-muted mt-1 text-sm">No active donation matches</p>}
          >
            <ul class="mt-2 flex flex-col gap-3" aria-label="Active donation matches">
              <For each={overview().matches}>
                {(match) => <MatchItem match={match} now={props.now} />}
              </For>
            </ul>
          </Show>
        </div>
      )}
    </Show>
  </section>
)
