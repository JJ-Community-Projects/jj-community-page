import {
  type Component,
  createEffect,
  createSignal,
  createUniqueId,
  For,
  on,
  onCleanup,
  Show,
} from 'solid-js'
import type { DonationFilter } from '../../../lib/schema/donationReader.ts'
import {
  currencyExponent,
  fromMinorUnits,
  toMinorUnits,
} from '../../../lib/services/donationAmount.ts'
import { Button } from '../../ui/Button'
import { Checkbox, fieldClass, SearchField } from '../../ui/Form'
import { Select } from '../../ui/Select'
import { cn } from '../../ui/cn'
import {
  countFilters,
  fromLocalInput,
  oneHourAgo,
  type ReaderView,
  startOfToday,
  TIME_RANGE_LABELS,
  TIME_RANGES,
  type TimeRange,
  toLocalInput,
  TOGGLES,
  type ToggleKey,
} from './view.ts'

const SEARCH_DEBOUNCE_MS = 300

/** Campaign ids are UUIDs, so this can't collide. */
const ALL_MEMBERS = 'all'

const TOGGLE_HELP: Record<ToggleKey, string> = {
  hasComment: 'The donor left a message.',
  hasReward: "The donor claimed one of the campaign's rewards.",
  hasPoll: "The donation voted in one of the campaign's polls.",
  hasTarget: "The donation counts towards one of the campaign's targets.",
  hasMatch: 'Made while a donation match was running, so a sponsor matched it.',
}

/** Clicking the explainer toggles like the label (Kobalte links it via aria-describedby). */
const onExplainerClick = (event: MouseEvent, toggle: () => void) => {
  const root = event.currentTarget as HTMLElement
  const target = event.target as Node
  const described = root.querySelector('input')?.getAttribute('aria-describedby') ?? ''
  const hit = described
    .split(/\s+/)
    .some((id) => id !== '' && document.getElementById(id)?.contains(target) === true)
  if (hit) toggle()
}

type AmountInputProps = {
  /** Always the accessible name. */
  label: string
  /** Shown instead of `label` on very narrow screens, so it never wraps. */
  short: string
  /** Minor units of `currency`. */
  value: number | undefined
  currency: string | null
  onChange: (minor: number | undefined) => void
}

/** Typed in major units ("5.50"), stored as minor units. */
const AmountInput: Component<AmountInputProps> = (props) => {
  const id = createUniqueId()
  // Raw text until valid and blurred
  const [draft, setDraft] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string>()

  const shown = () => {
    const d = draft()
    if (d !== null) return d
    if (props.value === undefined || !props.currency) return ''
    try {
      return fromMinorUnits(props.value, props.currency)
    } catch {
      return ''
    }
  }

  const onInput = (raw: string) => {
    setDraft(raw)
    const value = raw.trim()
    if (!value) {
      setError(undefined)
      return props.onChange(undefined)
    }
    const currency = props.currency
    if (!currency) return
    try {
      const minor = toMinorUnits(value, currency)
      if (minor < 0) throw new RangeError('negative')
      setError(undefined)
      props.onChange(minor)
    } catch {
      const decimals = currencyExponent(currency)
      setError(
        decimals === 0
          ? 'Enter a whole amount, like 500'
          : `Enter an amount like 5 or 5.${'5'.padEnd(decimals, '0')}`,
      )
      // Invalid bound stays out of the query
      props.onChange(undefined)
    }
  }

  return (
    <div class="flex min-w-0 flex-col gap-1">
      <label for={id} class="text-fg-muted text-xs font-semibold whitespace-nowrap">
        <span aria-hidden="true" class="min-[400px]:hidden">
          {props.short}
        </span>
        <span class="sr-only min-[400px]:not-sr-only">{props.label}</span>
        <Show when={props.currency}>{(c) => <span> ({c()})</span>}</Show>
      </label>
      <input
        id={id}
        type="text"
        inputmode="decimal"
        autocomplete="off"
        maxLength={16}
        value={shown()}
        disabled={!props.currency}
        aria-invalid={error() ? true : undefined}
        aria-describedby={error() ? `${id}-error` : undefined}
        onInput={(e) => onInput(e.currentTarget.value)}
        onBlur={() => !error() && setDraft(null)}
        class={cn(fieldClass.input, 'h-9', error() && 'ring-danger-500')}
      />
      <Show when={error()}>
        <p id={`${id}-error`} class={fieldClass.error}>
          {error()}
        </p>
      </Show>
    </div>
  )
}

type DonationFiltersProps = {
  view: ReaderView
  onChange: (view: ReaderView) => void
  /** Amount filters compare the converted amount; null until known. */
  currency: string | null
  /** Team campaigns: member campaigns seen so far, [id, name]. */
  members: [string, string][] | null
}

export const DonationFilters: Component<DonationFiltersProps> = (props) => {
  const setFilter = (patch: Partial<DonationFilter>) =>
    props.onChange({ ...props.view, filter: { ...props.view.filter, ...patch } })

  // Field updates at once, query debounced
  const [search, setSearch] = createSignal(props.view.filter.q ?? '')
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(searchTimer))
  const onSearch = (value: string) => {
    const text = value.slice(0, 100)
    setSearch(text)
    clearTimeout(searchTimer)
    searchTimer = setTimeout(
      () => setFilter({ q: text.trim() || undefined }),
      SEARCH_DEBOUNCE_MS,
    )
  }
  // View replaced from outside (restored prefs, "Clear filters") resets the field
  createEffect(
    on(
      () => props.view.filter.q,
      (q) => {
        if ((q ?? '') !== search().trim()) setSearch(q ?? '')
      },
      { defer: true },
    ),
  )

  const setRange = (range: TimeRange) => {
    const filter = { ...props.view.filter }
    if (range === 'all') {
      delete filter.from
      delete filter.to
    } else if (range === 'hour') {
      filter.from = oneHourAgo()
      delete filter.to
    } else if (range === 'today') {
      filter.from = startOfToday()
      delete filter.to
    }
    props.onChange({ ...props.view, filter, range })
  }

  const fromId = createUniqueId()
  const toId = createUniqueId()

  const active = () => countFilters(props.view.filter) > 0

  // Keeps the read toggle (not a filter)
  const clearAll = () => {
    clearTimeout(searchTimer)
    setSearch('')
    props.onChange({ ...props.view, filter: {}, range: 'all' })
  }

  const memberOptions = () => [ALL_MEMBERS, ...(props.members ?? []).map(([id]) => id)]
  const memberName = (id: string) =>
    id === ALL_MEMBERS
      ? 'All member campaigns'
      : (props.members?.find(([m]) => m === id)?.[1] ?? 'Member campaign')

  return (
    <div class="flex flex-col gap-3">
      <SearchField
        label="Search donor names and comments"
        placeholder="Search names and comments"
        value={search()}
        onInput={onSearch}
      />

      <div class="grid grid-cols-2 items-start gap-3">
        <AmountInput
          label="Min amount"
          short="Min"
          value={props.view.filter.amountMin}
          currency={props.currency}
          onChange={(amountMin) => setFilter({ amountMin })}
        />
        <AmountInput
          label="Max amount"
          short="Max"
          value={props.view.filter.amountMax}
          currency={props.currency}
          onChange={(amountMax) => setFilter({ amountMax })}
        />
      </div>

      <div class="grid grid-cols-1 items-start gap-3 sm:grid-cols-2">
        <Select
          label="Time"
          showLabel
          size="sm"
          class="sm:col-span-2"
          options={TIME_RANGES}
          value={props.view.range}
          onChange={setRange}
          format={(range) => TIME_RANGE_LABELS[range]}
        />
        <Show when={props.view.range === 'custom'}>
          <div class="flex min-w-0 flex-col gap-1">
            <label for={fromId} class="text-fg-muted text-xs font-semibold">
              From
            </label>
            <input
              id={fromId}
              type="datetime-local"
              value={toLocalInput(props.view.filter.from)}
              onChange={(e) =>
                setFilter({ from: fromLocalInput(e.currentTarget.value) })
              }
              class={cn(fieldClass.input, 'h-9')}
            />
          </div>
          <div class="flex min-w-0 flex-col gap-1">
            <label for={toId} class="text-fg-muted text-xs font-semibold">
              To
            </label>
            <input
              id={toId}
              type="datetime-local"
              value={toLocalInput(props.view.filter.to)}
              onChange={(e) =>
                setFilter({ to: fromLocalInput(e.currentTarget.value, true) })
              }
              class={cn(fieldClass.input, 'h-9')}
            />
          </div>
        </Show>
      </div>

      <Show when={props.members}>
        <Select
          label="Member campaign"
          showLabel
          size="sm"
          options={memberOptions()}
          value={props.view.filter.memberCampaignId ?? ALL_MEMBERS}
          onChange={(id) => setFilter({ memberCampaignId: id === ALL_MEMBERS ? undefined : id })}
          format={memberName}
        />
      </Show>

      <fieldset class="flex flex-col gap-2">
        <legend class="text-fg-muted mb-1 text-xs font-semibold">Show only</legend>
        <div class="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <For each={TOGGLES}>
            {([key, label]) => {
              const set = (checked: boolean) => {
                const patch: Partial<DonationFilter> = {}
                patch[key] = checked || undefined
                setFilter(patch)
              }
              return (
                <div
                  class="cursor-pointer"
                  onClick={(e) => onExplainerClick(e, () => set(props.view.filter[key] !== true))}
                >
                  <Checkbox
                    label={label}
                    description={TOGGLE_HELP[key]}
                    checked={props.view.filter[key] === true}
                    onChange={set}
                  />
                </div>
              )
            }}
          </For>
        </div>
      </fieldset>

      <Show when={active()}>
        <Button size="sm" variant="ghost" class="self-start" onClick={clearAll}>
          Clear filters
        </Button>
      </Show>
    </div>
  )
}
