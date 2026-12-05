import {
  type Component,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  Match,
  Show,
  Switch,
} from 'solid-js'
import { useMutation, useQuery } from '@tanstack/solid-query'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import { Button } from '../../ui/Button'
import { fieldClass, SearchField } from '../../ui/Form'
import { Chip } from '../../ui/Labels'
import { Alert, Skeleton } from '../../ui/Status'
import { cn, focusRing } from '../../ui/cn'
import type { SelectedCampaign } from './CampaignSwitcher.tsx'
import { errorCode, readerErrorMessage, retryUnlessFinal } from './format.ts'

const MAX_MATCHES = 50

type AdminCampaignPickerProps = {
  selectedId: string | null
  onSelect: (campaign: SelectedCampaign) => void
}

/** Admins: any Jingle Jam campaign by name or owner, or any campaign by its Tiltify link. */
export const AdminCampaignPicker: Component<AdminCampaignPickerProps> = (props) => {
  const api = orpcPrivate.donationReader.admin
  const options = useQuery(() =>
    api.campaignOptions.queryOptions({
      staleTime: 10 * 60_000,
      retry: retryUnlessFinal,
    }),
  )

  const [search, setSearch] = createSignal('')
  const matches = createMemo(() => {
    const all = options.data ?? []
    const needle = search().trim().toLowerCase()
    const found = needle
      ? all.filter(
          (o) =>
            o.name.toLowerCase().includes(needle) ||
            (o.ownerName?.toLowerCase().includes(needle) ?? false),
        )
      : all
    return { shown: found.slice(0, MAX_MATCHES), total: found.length }
  })

  // Paste a link: resolved by the server (Tiltify lookup)
  const linkId = createUniqueId()
  const [link, setLink] = createSignal('')
  const [linkError, setLinkError] = createSignal<string>()
  const resolve = useMutation(() => api.resolveUrl.mutationOptions({
    onMutate: () => setLinkError(undefined),
    onSuccess: (campaign) => {
      if (!campaign) {
        setLinkError('No campaign found for that.')
        return
      }
      setLink('')
      props.onSelect({
        id: campaign.id,
        name: campaign.name,
        kind: campaign.kind,
        url: campaign.url,
      })
    },
    onError: (error) =>
      setLinkError(
        errorCode(error) === 'BAD_REQUEST'
          ? 'Paste a Tiltify campaign link (tiltify.com/@user/campaign or tiltify.com/+team/campaign), @user/campaign, +team/campaign, a campaign id or a Jingle Jam streamer slug.'
          : readerErrorMessage(error),
      ),
  }))
  const submitLink = (e: SubmitEvent) => {
    e.preventDefault()
    const url = link().trim()
    if (!url) return setLinkError('Paste a Tiltify campaign link first.')
    if (url.length > 300) return setLinkError('That link is too long.')
    resolve.mutate({ url })
  }

  return (
    <div class="flex flex-col gap-3">
      <h2 class="text-base font-semibold">Pick a campaign</h2>

      <form class="flex flex-col gap-1" onSubmit={submitLink}>
        <label for={linkId} class={fieldClass.label}>
          Paste a Tiltify link
        </label>
        <div class="flex gap-2">
          <input
            id={linkId}
            type="text"
            inputmode="url"
            autocomplete="off"
            maxLength={300}
            placeholder="https://tiltify.com/@user/campaign"
            value={link()}
            onInput={(e) => {
              setLink(e.currentTarget.value)
              setLinkError(undefined)
            }}
            aria-invalid={linkError() ? true : undefined}
            aria-describedby={linkError() ? `${linkId}-error` : undefined}
            class={cn(fieldClass.input, 'h-9 min-w-0 flex-1', linkError() && 'ring-danger-500')}
          />
          <Button type="submit" size="sm" class="h-9" disabled={resolve.isPending}>
            {resolve.isPending ? 'Looking up…' : 'Open'}
          </Button>
        </div>
        <Show when={linkError()}>
          <p id={`${linkId}-error`} class={fieldClass.error} role="alert">
            {linkError()}
          </p>
        </Show>
      </form>

      <div class="flex flex-col gap-2">
        <SearchField
          label="Search Jingle Jam campaigns by name or owner"
          placeholder="Search Jingle Jam campaigns"
          value={search()}
          onInput={setSearch}
          loading={options.isPending}
        />
        <Switch>
          <Match when={options.isPending}>
            <div class="flex flex-col gap-1.5">
              <Skeleton class="h-10 w-full" />
              <Skeleton class="h-10 w-full" />
              <Skeleton class="h-10 w-full" />
            </div>
          </Match>
          <Match when={options.isError}>
            <Alert tone="warning">{readerErrorMessage(options.error)}</Alert>
          </Match>
          <Match when={matches().total === 0}>
            <p class="text-fg-muted text-sm">No Jingle Jam campaign matches.</p>
          </Match>
          <Match when={options.data}>
            <ul class="flex max-h-96 flex-col gap-1.5 overflow-y-auto p-0.5">
              <For each={matches().shown}>
                {(option) => (
                  <li>
                    <button
                      type="button"
                      aria-pressed={option.id === props.selectedId}
                      onClick={() =>
                        props.onSelect({
                          id: option.id,
                          name: option.name,
                          kind: option.kind,
                          url: option.url,
                        })
                      }
                      class={cn(
                        'rounded-group flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left ring-1 transition-colors',
                        option.id === props.selectedId
                          ? 'bg-accent-soft ring-accent-soft-line'
                          : 'bg-surface-strong ring-line hover:bg-tint',
                        focusRing,
                      )}
                    >
                      <span class="min-w-0 flex-1">
                        <span class="text-fg block truncate text-sm font-semibold">
                          {option.name}
                        </span>
                        <Show when={option.ownerName}>
                          <span class="text-fg-muted block truncate text-xs">
                            {option.ownerName}
                          </span>
                        </Show>
                      </span>
                      <Show when={option.kind === 'team'}>
                        <Chip size="sm" tone="accent">
                          Team
                        </Chip>
                      </Show>
                    </button>
                  </li>
                )}
              </For>
            </ul>
            <Show when={matches().total > MAX_MATCHES}>
              <p class="text-fg-muted text-xs">
                Showing {MAX_MATCHES} of {matches().total.toLocaleString()}. Search to narrow it
                down.
              </p>
            </Show>
          </Match>
        </Switch>
      </div>
    </div>
  )
}
