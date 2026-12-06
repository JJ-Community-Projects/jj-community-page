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
  /** Shape and access checked by the page; the panel refuses a campaign that isn't theirs. */
  campaignId: string
}

const READER_URL = '/dashboard/donations'

const Focus: Component<DonationReaderFocusProps> = (props) => {
  // Page already checked access, so prefs load right away
  const { view, setView, restored } = useSavedView({ enabled: () => true })
  // Same key as the panel's status query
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
      {/* Wait for the saved view, so the list isn't fetched twice (default, then saved) */}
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
            // No site header here, so the theme menu sits in the panel; restyle its canvas-made
            // trigger with panel colours and the chevron's 40 px height
            <div class="[&_button]:text-fg-muted [&_button:hover]:text-fg [&_button:hover]:bg-tint [&_button]:h-10">
              <ThemeMenu />
            </div>
          }
        />
      </Show>
    </div>
  )
}

/** Focused view island: one campaign, with a way back. */
export const DonationReaderFocus: Component<DonationReaderFocusProps> = (props) => (
  <QueryClientProvider client={readerQueryClient}>
    <Focus campaignId={props.campaignId} />
  </QueryClientProvider>
)
