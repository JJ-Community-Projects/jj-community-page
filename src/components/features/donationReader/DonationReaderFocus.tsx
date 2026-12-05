import { type Component, Show } from 'solid-js'
import { QueryClientProvider, useQuery } from '@tanstack/solid-query'
import { FaSolidArrowLeft } from 'solid-icons/fa'
import { ThemeMenu } from '../../layout/navigation/ThemeSwitch.tsx'
import { Button } from '../../ui/Button'
import { Spinner } from '../../ui/Status'
import { DonationReaderPanel } from './DonationReaderPanel.tsx'
import { panelClass } from './panel.ts'
import { readerQueryClient } from './queryClient.ts'
import { statusQueryOptions } from './useDonationFeed.ts'
import { useSavedView } from './useSavedView.ts'

export type DonationReaderFocusProps = {
  /** Checked by the page (shape and reader access); a campaign that isn't theirs is refused by the panel. */
  campaignId: string
}

const READER_URL = '/dashboard/donations'

const Focus: Component<DonationReaderFocusProps> = (props) => {
  // The page let them in already: no access check here, the prefs load right away
  const { view, setView, restored } = useSavedView({ enabled: () => true })
  // The panel's own status entry (same key): the name once the campaign has loaded
  const status = useQuery(() => statusQueryOptions(props.campaignId))
  const campaignName = () => status.data?.campaign?.name

  return (
    <div class="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-3 px-2 py-3 sm:px-4 sm:py-4">
      <h1 class="sr-only">Donation reader</h1>
      <div class="flex min-w-0 items-center gap-3">
        <Button size="sm" variant="canvas" href={READER_URL}>
          <FaSolidArrowLeft class="size-3" aria-hidden="true" />
          Back
        </Button>
        <Show when={campaignName()}>
          {(name) => <p class="text-on-canvas-muted min-w-0 truncate text-sm">{name()}</p>}
        </Show>
      </div>
      {/* After the saved view is in, so the list isn't fetched twice (default view, then saved) */}
      <Show
        when={restored()}
        fallback={
          <div class={panelClass('user', 'flex justify-center')}>
            <Spinner label="Loading the donation reader…" class="text-fg-muted" />
          </div>
        }
      >
        <DonationReaderPanel
          mode="user"
          campaign={{ id: props.campaignId }}
          view={view()}
          onViewChange={setView}
          headerActions={
            // No site header here, so the theme menu sits in the panel. Its trigger is made for
            // the red canvas: on the panel it takes the panel's text colours and the chevron's
            // 40 px height (the header's own menu stays as it is).
            <div class="[&_button]:text-fg-muted [&_button:hover]:text-fg [&_button:hover]:bg-tint [&_button]:h-10">
              <ThemeMenu />
            </div>
          }
        />
      </Show>
    </div>
  )
}

/** The reader for one campaign alone, with a way back (the focused view's island). */
export const DonationReaderFocus: Component<DonationReaderFocusProps> = (props) => (
  <QueryClientProvider client={readerQueryClient}>
    <Focus campaignId={props.campaignId} />
  </QueryClientProvider>
)
