import { type Component, For, Show } from 'solid-js'
import { useQuery } from '@tanstack/solid-query'
import { FaSolidArrowRight } from 'solid-icons/fa'
import { orpcPrivate } from '../../lib/orpc/client.ts'
import { UpcomingStreamRow } from '../features/schedules/common/StreamCard.tsx'
import { Button } from '../ui/Button'

/** How many upcoming headliners the strip shows; the rest are on /community/headliner. */
const SHOWN = 4

/** The next headliners (jj.headliner) and a link to the full headliner schedule. */
export const HeadlinerTicker: Component = () => {
  const headliner = useQuery(() =>
    orpcPrivate.jj.headliner.queryOptions({
      staleTime: 60_000,
      refreshInterval: 60_000 * 15,
    }),
  )

  const items = () => (headliner.data ?? []).slice(0, SHOWN)

  return (
    <Show when={items().length > 0}>
      <section
        class="flex w-full flex-col gap-1.5"
        aria-labelledby="upcoming-headliners"
      >
        <div class="flex items-center justify-between gap-2">
          <h2
            id="upcoming-headliners"
            class="text-on-canvas text-sm font-semibold"
          >
            Upcoming headliners
          </h2>
          <Button href="/community/headliner" size="sm" variant="canvas">
            Show more
            <FaSolidArrowRight class="size-3" aria-hidden="true" />
          </Button>
        </div>
        <ul class="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <For each={items()}>
            {(item) => (
              <li class="min-w-0">
                <UpcomingStreamRow stream={item.stream} user={item.owner} streamColor={item.color} />
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  )
}
