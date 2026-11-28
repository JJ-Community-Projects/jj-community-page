import { type Component, Show } from 'solid-js'
import { BiLogosTwitch, BiLogosYoutube } from 'solid-icons/bi'
import type { CommunityStream } from './communityScheduleData.ts'
import { cn } from '../ui/cn'

/**
 * Twitch icon + "/name" or YouTube icon + "/@name". Truncates; with `nowrap` it stays one line for a
 * caller that fits the font (`data-unfit` lets it wrap).
 */
export const CommunityChannelLine: Component<{
  stream: CommunityStream
  class?: string
  nowrap?: boolean
  ref?: (el: HTMLSpanElement) => void
}> = (props) => (
  <Show when={props.stream.channel}>
    {(channel) => (
      <span
        ref={props.ref}
        class={cn('inline-flex min-w-0 items-center gap-[0.3em]', props.class)}
      >
        <Show
          when={channel().twitch}
          fallback={
            <BiLogosYoutube
              class="size-[1.15em] shrink-0"
              aria-label="YouTube"
            />
          }
        >
          <BiLogosTwitch class="size-[1.15em] shrink-0" aria-label="Twitch" />
        </Show>
        <span
          class={
            props.nowrap
              ? 'min-w-0 whitespace-nowrap [[data-unfit]_&]:whitespace-normal'
              : 'truncate'
          }
        >
          /{channel().handle}
        </span>
      </span>
    )}
  </Show>
)
