import type { Component } from 'solid-js'
import { DonateIcon } from '../../common/icons/JJIcons'
import { cn, focusRing } from '../../ui/cn'
import { DONATE_URL } from './navItems'

/** Header Donate button; replaces the countdown while Jingle Jam runs. */
export const HeaderDonate: Component = () => (
  <a
    href={DONATE_URL}
    target="_blank"
    rel="noopener"
    class={cn(
      'text-primary hover:bg-surface flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors md:px-4 md:py-2 md:text-base dark:hover:bg-neutral-200',
      focusRing,
    )}
  >
    Donate
    <DonateIcon class="size-4 md:size-5" />
  </a>
)
