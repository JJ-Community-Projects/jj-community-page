import {
  batch,
  type Component,
  createEffect,
  createSignal,
  Match,
  on,
  Show,
  Switch,
  untrack,
} from 'solid-js'
import { QueryClientProvider, useQuery } from '@tanstack/solid-query'
import { FaSolidHandHoldingHeart } from 'solid-icons/fa'
import { orpcPrivate } from '../../../lib/orpc/client.ts'
import { Button } from '../../ui/Button'
import { Alert, EmptyState, Spinner } from '../../ui/Status'
import { cn } from '../../ui/cn'
import { AdminCampaignPicker } from './AdminCampaignPicker.tsx'
import { CampaignSwitcher, type SelectedCampaign } from './CampaignSwitcher.tsx'
import { DonationReaderPanel } from './DonationReaderPanel.tsx'
import { errorCode, readerErrorMessage, retryUnlessFinal } from './format.ts'
import { panelClass, type ReaderMode } from './panel.ts'
import { readerQueryClient } from './queryClient.ts'
import { useSavedView } from './useSavedView.ts'

export type DonationReaderProps = {
  /** `user`: the caller's own campaigns; `admin`: any Jingle Jam campaign or Tiltify link. */
  mode: ReaderMode
  /**
   * User mode, admins only (the page passes it for admins alone): `?campaign=` of the page, a
   * Tiltify link, `@user/slug`, `+team/slug`, campaign id or Jingle Jam streamer slug. Opens that
   * campaign in the regular reader until the admin goes back to their own campaigns.
   */
  adminCampaignRef?: string
}

/** Drops `?campaign=` from the address bar, without a reload. */
function dropCampaignParam() {
  const url = new URL(window.location.href)
  if (!url.searchParams.has('campaign')) return
  url.searchParams.delete('campaign')
  history.replaceState(history.state, '', url)
}

const Reader: Component<DonationReaderProps> = (props) => {
  const api = orpcPrivate.donationReader
  // Fetched once: a failed background refetch must never replace an open reader
  const access = useQuery(() =>
    api.access.queryOptions({
      retry: retryUnlessFinal,
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: false,
    }),
  )
  const allowed = () =>
    access.data?.allowed === true &&
    (props.mode === 'user' || access.data?.admin === true)

  const [selected, setSelected] = createSignal<SelectedCampaign | null>(null)
  // Mobile: the campaign list folds away once a campaign is open (always shown on large screens)
  const [pickerOpen, setPickerOpen] = createSignal(true)

  const { prefs, prefsSettled, patchPrefs, view, setView, restored } = useSavedView({
    enabled: allowed,
  })
  // Admins reopen their last campaign once the prefs are in (users get it through the switcher)
  createEffect(
    on(
      restored,
      (done) => {
        if (!done || props.mode !== 'admin') return
        const last = prefs.data?.lastCampaignId
        if (last && !selected()) {
          setSelected({ id: last })
          setPickerOpen(false)
        }
      },
      { defer: true },
    ),
  )

  // Admins: a restored campaign is only an id; fill name, kind and link from the picker's list
  // (shared cache entry). One that isn't a Jingle Jam campaign keeps the status() name.
  const campaignOptions = useQuery(() =>
    api.admin.campaignOptions.queryOptions({
      enabled: props.mode === 'admin' && allowed(),
      staleTime: 10 * 60_000,
      retry: retryUnlessFinal,
    }),
  )
  createEffect(() => {
    const current = selected()
    if (!current || current.name !== undefined) return
    const option = campaignOptions.data?.find((o) => o.id === current.id)
    if (option) {
      setSelected({ id: option.id, name: option.name, kind: option.kind, url: option.url })
    }
  })

  const select = (campaign: SelectedCampaign) => {
    if (campaign.id !== selected()?.id) {
      // A member campaign belongs to the campaign it was picked on
      setView((v) => ({ ...v, filter: { ...v.filter, memberCampaignId: undefined } }))
    }
    setSelected(campaign)
    setPickerOpen(false)
    // subscribe() stores it server-side as the last campaign; mirror that in the cache
    patchPrefs({ lastCampaignId: campaign.id })
  }

  // Admins in user mode: `?campaign=` opens that campaign (resolved by the server) instead of
  // their own, until they pick one of theirs or go back. Testers never get the prop.
  const [adminRef, setAdminRef] = createSignal(
    untrack(() => (props.mode === 'user' ? props.adminCampaignRef : undefined)) ?? null,
  )
  const adminCampaign = useQuery(() =>
    api.admin.resolveUrl.queryOptions({
      input: { url: adminRef() ?? '' },
      enabled: adminRef() !== null && access.data?.admin === true,
      retry: retryUnlessFinal,
      staleTime: Number.POSITIVE_INFINITY,
      refetchOnWindowFocus: false,
    }),
  )
  const adminView = () => adminRef() !== null && access.data?.admin === true
  const adminFound = () => (adminView() ? adminCampaign.data : undefined)
  createEffect(() => {
    const found = adminFound()
    if (!found) return
    untrack(() => {
      if (selected()?.id !== found.id) {
        select({ id: found.id, name: found.name, kind: found.kind, url: found.url })
      }
    })
  })
  const leaveAdminView = () => {
    dropCampaignParam()
    setAdminRef(null)
  }
  // Back to the normal selection: the switcher picks the last (or first active) campaign again
  const backToOwn = () => {
    batch(() => {
      leaveAdminView()
      setSelected(null)
      setPickerOpen(true)
    })
  }
  // A campaign of their own ends the admin view
  const selectOwn = (campaign: SelectedCampaign) => {
    batch(() => {
      if (adminRef() !== null) leaveAdminView()
      select(campaign)
    })
  }
  // Held back (undefined) during an admin view, so the switcher doesn't pick one of the admin's
  // own campaigns over it; released on the way back, so it picks the normal one then
  const switcherInitialId = () =>
    prefsSettled() && !adminView() ? (prefs.data?.lastCampaignId ?? null) : undefined
  const kindLabel = (kind: SelectedCampaign['kind']) =>
    kind === 'team' ? 'Team campaign' : 'Campaign'
  const adminTiltifyUrl = () => {
    const url = adminFound()?.url
    return url && url.startsWith('https://') ? url : null
  }
  const backButton = () => (
    <Button size="sm" variant="ghost" onClick={backToOwn}>
      Back to my campaigns
    </Button>
  )

  return (
    <Switch>
      <Match when={access.isPending}>
        <div class={panelClass(props.mode, 'flex justify-center')}>
          <Spinner label="Loading the donation reader…" class="text-fg-muted" />
        </div>
      </Match>
      <Match when={access.isError && !access.data}>
        <Alert tone="warning">{readerErrorMessage(access.error)}</Alert>
      </Match>
      <Match when={!allowed()}>
        <div class={panelClass(props.mode)}>
          <EmptyState
            icon={<FaSolidHandHoldingHeart aria-hidden="true" />}
            title="The donation reader isn't open to you yet"
          >
            It is in testing with a small group of streamers for now.
          </EmptyState>
        </div>
      </Match>
      <Match when={true}>
        <div class="grid w-full min-w-0 items-start gap-3 lg:grid-cols-[18rem_minmax(0,1fr)]">
          <aside class={panelClass(props.mode, 'flex min-w-0 flex-col gap-2')}>
            <Show when={selected()}>
              <Button
                size="sm"
                variant="ghost"
                class="self-start lg:hidden"
                aria-expanded={pickerOpen()}
                onClick={() => setPickerOpen((open) => !open)}
              >
                {pickerOpen() ? 'Hide campaigns' : 'Change campaign'}
              </Button>
            </Show>
            <div class={cn(!pickerOpen() && 'hidden lg:block')}>
              <Show
                when={props.mode === 'admin'}
                fallback={
                  <CampaignSwitcher
                    selectedId={selected()?.id ?? null}
                    onSelect={selectOwn}
                    initialId={switcherInitialId()}
                  />
                }
              >
                <AdminCampaignPicker selectedId={selected()?.id ?? null} onSelect={select} />
              </Show>
            </div>
          </aside>

          <div class="flex min-w-0 flex-col gap-3">
            <Switch>
              <Match when={adminView() && adminCampaign.isPending}>
                <div class={panelClass(props.mode, 'flex justify-center')}>
                  <Spinner label="Opening the campaign…" class="text-fg-muted" />
                </div>
              </Match>
              <Match when={adminView() && adminCampaign.isError}>
                <Alert tone="warning" action={backButton()}>
                  {errorCode(adminCampaign.error) === 'BAD_REQUEST'
                    ? `“${adminRef()}” isn't a Tiltify link, @user/slug, +team/slug, campaign id or Jingle Jam streamer slug.`
                    : readerErrorMessage(adminCampaign.error)}
                </Alert>
              </Match>
              <Match when={adminView() && adminCampaign.data === null}>
                <Alert tone="warning" action={backButton()}>
                  No campaign found for “{adminRef()}”.
                </Alert>
              </Match>
              <Match when={adminFound()}>
                {(found) => (
                  <Alert action={backButton()}>
                    <p class="text-fg-muted flex flex-wrap items-center gap-x-1.5">
                      <span class="text-fg font-semibold">Admin view</span>
                      <span aria-hidden="true">·</span>
                      <span class="min-w-0 break-words">{found().name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{kindLabel(found().kind)}</span>
                      <Show when={adminTiltifyUrl()}>
                        {(url) => (
                          <>
                            <span aria-hidden="true">·</span>
                            <a
                              href={url()}
                              target="_blank"
                              rel="noopener noreferrer"
                              class="text-fg font-medium underline"
                            >
                              Tiltify
                              <span class="sr-only"> (opens in a new tab)</span>
                            </a>
                          </>
                        )}
                      </Show>
                    </p>
                  </Alert>
                )}
              </Match>
            </Switch>

            {/* Keyed by id: another campaign mounts a fresh panel (and socket), the same one stays */}
            <Show
              when={selected()?.id}
              keyed
              fallback={
                <Show when={!adminView()}>
                  <div class={panelClass(props.mode)}>
                    <EmptyState title="Pick a campaign">
                      Its donations show up here live, newest first.
                    </EmptyState>
                  </div>
                </Show>
              }
            >
              {(id) => (
                <DonationReaderPanel
                  mode={props.mode}
                  campaign={selected() ?? { id }}
                  view={view()}
                  onViewChange={setView}
                  focusedViewLink={props.mode === 'user'}
                />
              )}
            </Show>
          </div>
        </div>
      </Match>
    </Switch>
  )
}

/** The live Tiltify donation reader (an island with its own query client). */
export const DonationReader: Component<DonationReaderProps> = (props) => (
  <QueryClientProvider client={readerQueryClient}>
    <Reader mode={props.mode} adminCampaignRef={props.adminCampaignRef} />
  </QueryClientProvider>
)
