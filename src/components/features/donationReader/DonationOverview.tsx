import { type Component, For, Show } from 'solid-js'
import type { DonationReaderOverview } from '../../../lib/schema/donationReader.ts'
import { Skeleton } from '../../ui/Status'
import { panelClass, type ReaderMode } from './panel.ts'

const ITEMS: { key: keyof DonationReaderOverview; label: string }[] = [
  { key: 'total', label: 'Donations' },
  { key: 'last12h', label: 'Last 12 hours' },
  { key: 'read', label: 'Read' },
  { key: 'unread', label: 'Unread' },
]

const NUMBER = new Intl.NumberFormat('en-GB')

/**
 * The counts above the reader's list, over the whole campaign (the filters don't change them).
 * Kept current by the feed (socket events, own read marks, a 30 s poll); not a live region, so the counts don't talk over the announcements.
 */
export const DonationOverview: Component<{
  mode: ReaderMode
  overview: DonationReaderOverview | undefined
}> = (props) => (
  <section class={panelClass(props.mode)} aria-label="Overview">
    <dl class="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <For each={ITEMS}>
        {(item) => (
          <div class="min-w-0">
            <dt class="text-fg-muted text-xs">{item.label}</dt>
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
                {/* JSX, not a bare string: Show runs this once, the braces keep the count reactive */}
                {(overview) => <>{NUMBER.format(overview()[item.key])}</>}
              </Show>
            </dd>
          </div>
        )}
      </For>
    </dl>
  </section>
)
