import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  Show,
} from 'solid-js'
import { QueryClient } from '@tanstack/query-core'
import { QueryClientProvider, useQuery } from '@tanstack/solid-query'
import { twMerge } from 'tailwind-merge'
import { orpcPrivate } from '../../../../../lib/orpc/client.ts'
import type { DonationMatchSummary } from '../../../../../lib/orpc/private/overlay/contract.ts'

export type DonationMatchTheme = 'red' | 'blue' | 'black'
export type DonationMatchAlignment = 'left' | 'right'

export type DonationMatchCurrency = 'GBP' | 'USD' | 'EUR'

export type DonationMatchOverlayProps = {
  user?: string
  currency?: DonationMatchCurrency
  theme?: DonationMatchTheme
  alignment?: DonationMatchAlignment
  demo?: boolean
}

// Example amount per currency (about £668.45 converted)
const DEMO_AMOUNTS: Record<DonationMatchCurrency, number> = {
  GBP: 668.45,
  USD: 845.6,
  EUR: 788.75,
}

export const demoDonationMatch = (
  currency: DonationMatchCurrency = 'GBP',
): DonationMatchSummary => ({
  active: true,
  multiplier: 2,
  matched: { value: DEMO_AMOUNTS[currency], currency },
})

// Ribbon, the shade strip under it, and the amount's colour (the amount is red on blue too)
const COLORS: Record<
  DonationMatchTheme,
  { ribbon: string; shade: string; amount: string }
> = {
  red: {
    ribbon: 'var(--color-primary)',
    shade: 'var(--color-primary-shade)',
    amount: 'var(--color-primary)',
  },
  blue: {
    ribbon: 'var(--color-accent)',
    shade: 'var(--color-accent-shade)',
    amount: 'var(--color-primary)',
  },
  black: {
    ribbon: 'var(--color-ink)',
    shade: 'black',
    amount: 'var(--color-ink)',
  },
}

// Right (default): tail notch on the ribbon's left end, the amount box on the right pointing left
// into the ribbon. Left: the mirror image.
const SHAPES: Record<DonationMatchAlignment, { ribbon: string; amount: string }> = {
  right: {
    ribbon: 'polygon(0 0, 100% 0, 100% 100%, 0 100%, 15px 50%)',
    amount: 'polygon(15px 0, 100% 0, 100% 100%, 15px 100%, 0 50%)',
  },
  left: {
    ribbon: 'polygon(0 0, 100% 0, calc(100% - 15px) 50%, 100% 100%, 0 100%)',
    amount:
      'polygon(0 0, calc(100% - 15px) 0, 100% 50%, calc(100% - 15px) 100%, 0 100%)',
  },
}

const formatAmount = (m: NonNullable<DonationMatchSummary['matched']>) => {
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: m.currency,
    }).format(m.value)
  } catch {
    return `${m.value.toFixed(2)} ${m.currency}`
  }
}

// Invisible (renders nothing) unless a donation match is running on the campaign: also while
// loading, on errors with nothing shown yet, and without a user. Fades in and out.
const Body: Component<DonationMatchOverlayProps> = (props) => {
  const demo = props.demo ?? false
  const colors = COLORS[props.theme ?? 'red']
  const left = props.alignment === 'left'
  const shapes = SHAPES[left ? 'left' : 'right']

  const q = useQuery(() =>
    orpcPrivate.overlay.donationMatch.queryOptions({
      input: {
        tiltifySlug: props.user ?? '',
        currency: props.currency ?? 'GBP',
      },
      enabled: !demo && Boolean(props.user),
      staleTime: 10_000,
      refetchInterval: 30_000,
      refetchIntervalInBackground: true,
      refetchOnWindowFocus: false,
      placeholderData: (prev) => prev,
    }),
  )

  const current = () => (demo ? demoDonationMatch(props.currency) : q.data)

  // `shown` keeps the last running match on screen while the ribbon fades out
  const [shown, setShown] = createSignal<DonationMatchSummary | null>(null)
  const [visible, setVisible] = createSignal(false)
  let frame = 0
  createEffect(
    on(current, (data) => {
      cancelAnimationFrame(frame)
      if (data?.active) {
        setShown(data)
        // Two frames: the first paint is the hidden state, so the fade-in runs
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() => setVisible(true))
        })
      } else {
        setVisible(false)
      }
    }),
  )
  onCleanup(() => cancelAnimationFrame(frame))

  return (
    <div
      class={twMerge(
        'flex w-full',
        left ? 'justify-start' : 'justify-end',
      )}
    >
      <Show when={shown()}>
        {(match) => (
          <div
            class={twMerge(
              'flex items-start font-babas leading-none uppercase transition-[opacity,translate] duration-300 ease-out motion-reduce:transition-none',
              left && 'flex-row-reverse',
              visible() ? 'translate-x-0 opacity-100' : 'opacity-0',
              !visible() && (left ? '-translate-x-4' : 'translate-x-4'),
            )}
            aria-hidden={!visible()}
          >
            <div class="flex flex-col">
              <div
                class="flex h-[40px] items-center pr-7 pl-7 text-[30px] whitespace-nowrap text-white"
                style={{
                  background: colors.ribbon,
                  'clip-path': shapes.ribbon,
                }}
              >
                {match().multiplier}× Donation match
              </div>
              <div class="h-2" style={{ background: colors.shade }} />
            </div>
            <Show when={match().matched}>
              {(matched) => (
                <div
                  class={twMerge(
                    'flex h-[40px] items-center text-[30px] whitespace-nowrap tabular-nums',
                    // overlaps the ribbon by its point; later in the DOM, so it paints on top
                    left ? '-mr-3 pr-7 pl-4' : '-ml-3 pr-4 pl-7',
                  )}
                  style={{
                    background: 'white',
                    color: colors.amount,
                    'clip-path': shapes.amount,
                  }}
                >
                  {formatAmount(matched())}
                </div>
              )}
            </Show>
          </div>
        )}
      </Show>
    </div>
  )
}

export const DonationMatchOverlay: Component<DonationMatchOverlayProps> = (
  props,
) => (
  <QueryClientProvider client={new QueryClient()}>
    <Body {...props} />
  </QueryClientProvider>
)
