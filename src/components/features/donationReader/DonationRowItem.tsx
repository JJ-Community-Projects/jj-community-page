import { type Component, Show } from 'solid-js'
import {
  FaRegularCircle,
  FaSolidBullseye,
  FaSolidCircleCheck,
  FaSolidGift,
  FaSolidHandshake,
  FaSolidRepeat,
  FaSolidSquarePollVertical,
} from 'solid-icons/fa'
import type { DonationRow } from '../../../lib/schema/donationReader.ts'
import { Chip } from '../../ui/Labels'
import { cn, focusRing } from '../../ui/cn'
import { formatAbsolute, formatAmount, formatRelative } from './format.ts'

type DonationRowItemProps = {
  row: DonationRow
  /** Team campaigns show the member campaign a donation was made on. */
  showMember: boolean
  now: number
  /** Arrived live just now (or is back after a failed read mark): plays the enter animation. */
  fresh: boolean
  /** On its way out of the list (rowExit.ts animates it; the fade owns the opacity meanwhile). */
  leaving: boolean
  /** A read toggle of this row is on its way to the server. */
  readPending: boolean
  onToggleRead: (read: boolean) => void
}

const chipIcon = 'size-2.5'

/**
 * One donation: amount, donor, comment, time, extras and the read tick. The `li` is a one-track
 * grid and the spacing to the next row sits inside its content box, so an exit can collapse the
 * track (rowExit.ts) and close the whole gap.
 */
export const DonationRowItem: Component<DonationRowItemProps> = (props) => {
  const read = () => props.row.readBy !== null
  const comment = () => props.row.donorComment?.trim() ?? ''
  const amount = () => formatAmount(props.row.amountMinor, props.row.currency)
  const toggle = () => {
    if (!props.readPending && !props.leaving) props.onToggleRead(!read())
  }
  // The whole card ticks it too (pointer users). The tick button stays the keyboard and screen
  // reader control, so the card gets no role or tab stop of its own.
  const onCardClick = (event: MouseEvent) => {
    // the tick and any other control handle their own clicks
    if ((event.target as Element).closest('button, a, input, select, textarea, [role="button"]')) return
    // finishing a text selection (copying a comment) isn't a tick
    if (window.getSelection()?.toString()) return
    toggle()
  }
  return (
    <li class="grid" data-donation-id={props.row.id}>
      <div class="pb-2">
        <div
          onClick={onCardClick}
          class={cn(
            'rounded-group bg-surface-strong ring-line hover:ring-line-strong flex cursor-pointer items-start gap-3 p-3 ring-1 transition-[opacity,box-shadow] duration-200',
            props.readPending && 'cursor-wait',
            read() && !props.leaving && 'opacity-60',
            props.fresh && 'motion-safe:animate-chip-in',
          )}
        >
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span class="text-raised text-base font-bold tabular-nums">
                {amount()}
              </span>
              <span class="min-w-0 font-semibold break-words">
                {props.row.donorName}
              </span>
              <time
                datetime={props.row.completedAt}
                title={formatAbsolute(props.row.completedAt)}
                class="text-fg-muted text-xs"
              >
                {formatRelative(props.row.completedAt, props.now)}
              </time>
            </div>
            <Show when={props.showMember && props.row.memberCampaignName}>
              {(name) => (
                <p class="text-fg-muted truncate text-xs">via {name()}</p>
              )}
            </Show>
            <Show when={comment()}>
              <p class="text-fg mt-1 text-sm break-words whitespace-pre-line">
                {comment()}
              </p>
            </Show>
            <Show
              when={
                props.row.rewardIds.length > 0 ||
                props.row.pollId ||
                props.row.targetId ||
                props.row.hasMatch ||
                props.row.sustained
              }
            >
              <div class="mt-1.5 flex flex-wrap gap-1">
                <Show when={props.row.rewardIds.length > 0}>
                  <Chip size="sm" icon={<FaSolidGift class={chipIcon} aria-hidden="true" />}>
                    Reward
                  </Chip>
                </Show>
                <Show when={props.row.pollId}>
                  <Chip
                    size="sm"
                    icon={<FaSolidSquarePollVertical class={chipIcon} aria-hidden="true" />}
                  >
                    Poll
                  </Chip>
                </Show>
                <Show when={props.row.targetId}>
                  <Chip size="sm" icon={<FaSolidBullseye class={chipIcon} aria-hidden="true" />}>
                    Target
                  </Chip>
                </Show>
                <Show when={props.row.hasMatch}>
                  <Chip
                    size="sm"
                    tone="accent"
                    icon={<FaSolidHandshake class={chipIcon} aria-hidden="true" />}
                  >
                    Matched
                  </Chip>
                </Show>
                <Show when={props.row.sustained}>
                  <Chip size="sm" icon={<FaSolidRepeat class={chipIcon} aria-hidden="true" />}>
                    Monthly
                  </Chip>
                </Show>
              </div>
            </Show>
          </div>
          <button
            type="button"
            aria-pressed={read()}
            aria-label={`Read: ${amount()} from ${props.row.donorName}`}
            title={read() ? 'Mark as unread' : 'Mark as read'}
            // aria-disabled, not disabled: a disabled button drops keyboard focus mid-toggle
            aria-disabled={props.readPending || undefined}
            data-read-toggle
            onClick={toggle}
            class={cn(
              'flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-tint aria-disabled:cursor-wait aria-disabled:opacity-60',
              read() ? 'text-success-text' : 'text-fg-muted hover:text-fg',
              focusRing,
            )}
          >
            <Show
              when={read()}
              fallback={<FaRegularCircle class="size-5" aria-hidden="true" />}
            >
              <FaSolidCircleCheck class="size-5" aria-hidden="true" />
            </Show>
          </button>
        </div>
      </div>
    </li>
  )
}
