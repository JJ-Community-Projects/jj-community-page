import {
  type Component,
  createEffect,
  createMemo,
  For,
  Match,
  Show,
  Switch,
} from 'solid-js'
import { useMutation, useQuery, useQueryClient } from '@tanstack/solid-query'
import { FaSolidArrowsRotate, FaSolidChevronDown } from 'solid-icons/fa'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import type { DonationReaderCampaignItem } from '../../../lib/schema/donationReader.ts'
import { IconButton } from '../../ui/Button'
import { Chip } from '../../ui/Labels'
import { Alert, EmptyState, Skeleton } from '../../ui/Status'
import { cn, focusRing } from '../../ui/cn'
import { errorCode, readerErrorMessage, retryUnlessFinal } from './format.ts'

export type SelectedCampaign = {
  id: string
  name?: string
  kind?: 'campaign' | 'team'
  url?: string | null
}

type CampaignSwitcherProps = {
  selectedId: string | null
  onSelect: (campaign: SelectedCampaign) => void
  /** The last campaign from the prefs, once they have loaded (undefined = not yet). */
  initialId: string | null | undefined
}

const CampaignButton: Component<{
  item: DonationReaderCampaignItem
  selected: boolean
  onSelect: () => void
}> = (props) => (
  <button
    type="button"
    aria-pressed={props.selected}
    onClick={() => props.onSelect()}
    class={cn(
      'rounded-group flex w-full cursor-pointer flex-col items-start gap-1 px-3 py-2 text-left ring-1 transition-colors',
      props.selected
        ? 'bg-accent-soft ring-accent-soft-line'
        : 'bg-surface-strong ring-line hover:bg-tint',
      focusRing,
    )}
  >
    <span class="text-fg w-full truncate text-sm font-semibold">{props.item.name}</span>
    <Show when={props.item.jingleJam || props.item.kind === 'team' || props.item.teamName}>
      <span class="flex max-w-full flex-wrap gap-1">
        <Show when={props.item.jingleJam}>
          <Chip size="sm" tone="primary">
            Jingle Jam
          </Chip>
        </Show>
        <Show when={props.item.kind === 'team'}>
          <Chip size="sm" tone="accent">
            Team
          </Chip>
        </Show>
        <Show when={props.item.kind !== 'team' && props.item.teamName}>
          {(team) => <Chip size="sm">{team()}</Chip>}
        </Show>
      </span>
    </Show>
  </button>
)

const toSelected = (item: DonationReaderCampaignItem): SelectedCampaign => ({
  id: item.id,
  name: item.name,
  kind: item.kind,
  url: item.url,
})

/** The user's own Tiltify campaigns: active ones, then ended ones behind a disclosure. */
export const CampaignSwitcher: Component<CampaignSwitcherProps> = (props) => {
  const api = orpcPrivate.donationReader
  const queryClient = useQueryClient()
  const campaigns = useQuery(() =>
    api.campaigns.queryOptions({
      input: {},
      staleTime: 5 * 60_000,
      retry: retryUnlessFinal,
    }),
  )

  const refresh = useMutation(() =>
    api.campaigns.mutationOptions({
      onSuccess: (list) =>
        queryClient.setQueryData(api.campaigns.queryKey({ input: {} }), list),
    }),
  )

  const active = createMemo(() => campaigns.data?.campaigns.filter((c) => c.active) ?? [])
  const ended = createMemo(() => campaigns.data?.campaigns.filter((c) => !c.active) ?? [])

  // First selection: the last campaign if it is still listed, else the first active one
  let initialised = false
  createEffect(() => {
    const list = campaigns.data?.campaigns
    const initial = props.initialId
    if (initialised || !list || initial === undefined) return
    initialised = true
    if (props.selectedId) return
    const pick = list.find((c) => c.id === initial) ?? active()[0]
    if (pick) props.onSelect(toSelected(pick))
  })

  const fetchedAt = () => {
    const at = campaigns.data?.fetchedAt
    return at
      ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      : ''
  }

  const noAccount = () => errorCode(campaigns.error) === 'FORBIDDEN'

  return (
    <div class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <h2 class="min-w-0 flex-1 text-base font-semibold">Your campaigns</h2>
        <Show when={campaigns.isSuccess}>
          <IconButton
            size="sm"
            variant="ghost"
            aria-label="Refresh campaigns from Tiltify"
            title="Refresh from Tiltify"
            disabled={refresh.isPending}
            onClick={() => refresh.mutate({ force: true })}
          >
            <FaSolidArrowsRotate
              class={cn('size-3.5', refresh.isPending && 'animate-spin motion-reduce:animate-none')}
              aria-hidden="true"
            />
          </IconButton>
        </Show>
      </div>

      <Switch>
        <Match when={campaigns.isPending}>
          <div class="flex flex-col gap-2">
            <Skeleton class="h-12 w-full" />
            <Skeleton class="h-12 w-full" />
          </div>
        </Match>
        <Match when={noAccount() || campaigns.data?.campaigns.length === 0}>
          <EmptyState title="No Tiltify campaigns found for your account">
            The reader lists the Tiltify campaigns you run yourself and your teams' campaigns.
            Make sure your Tiltify account is linked, then refresh once your campaign exists on
            Tiltify.
          </EmptyState>
        </Match>
        <Match when={campaigns.isError}>
          <Alert
            tone="warning"
            action={
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Try again"
                onClick={() => void campaigns.refetch()}
              >
                <FaSolidArrowsRotate class="size-3.5" aria-hidden="true" />
              </IconButton>
            }
          >
            {readerErrorMessage(campaigns.error)}
          </Alert>
        </Match>
        <Match when={campaigns.data}>
          <Show when={campaigns.data?.stale}>
            <p class="text-fg-muted text-xs">
              Tiltify didn't answer, so this is the list from {fetchedAt()}.
            </p>
          </Show>
          <Show when={refresh.isError}>
            <p class="text-danger-text text-xs font-semibold">
              {readerErrorMessage(refresh.error)}
            </p>
          </Show>
          <Show
            when={active().length > 0}
            fallback={<p class="text-fg-muted text-sm">No active campaigns right now.</p>}
          >
            <ul class="flex flex-col gap-1.5">
              <For each={active()}>
                {(item) => (
                  <li>
                    <CampaignButton
                      item={item}
                      selected={item.id === props.selectedId}
                      onSelect={() => props.onSelect(toSelected(item))}
                    />
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <Show when={ended().length > 0}>
            <details
              class="group"
              open={ended().some((c) => c.id === props.selectedId)}
            >
              <summary
                class={cn(
                  'text-fg-muted hover:text-fg flex cursor-pointer list-none items-center gap-1.5 rounded-full py-1 text-sm font-semibold [&::-webkit-details-marker]:hidden',
                  focusRing,
                )}
              >
                <FaSolidChevronDown
                  class="size-3 -rotate-90 transition-transform duration-200 group-open:rotate-0 motion-reduce:transition-none"
                  aria-hidden="true"
                />
                Ended campaigns ({ended().length})
              </summary>
              <ul class="mt-1.5 flex flex-col gap-1.5">
                <For each={ended()}>
                  {(item) => (
                    <li>
                      <CampaignButton
                        item={item}
                        selected={item.id === props.selectedId}
                        onSelect={() => props.onSelect(toSelected(item))}
                      />
                    </li>
                  )}
                </For>
              </ul>
            </details>
          </Show>
        </Match>
      </Switch>
    </div>
  )
}
