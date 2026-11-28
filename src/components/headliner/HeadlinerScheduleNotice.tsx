import { type Component, Show } from 'solid-js'
import { cn } from '../ui/cn'

const variants = {
  /** Below the schedule, light text on the red canvas; with the community line. */
  canvas: 'text-on-canvas-muted mx-auto max-w-3xl items-center text-center text-sm',
  /** The stream dialog's fine print (Dialog `aside`). */
  compact: 'items-start',
}

/**
 * The headliner schedule's disclaimer: the headliners are different creators, so it points to their
 * own socials and the Jingle Jam site for updates (not the Yogscast, unlike YogsScheduleNotice).
 */
export const HeadlinerScheduleNotice: Component<{
  variant: keyof typeof variants
  class?: string
}> = (props) => (
  <div class={cn('flex flex-col gap-1 text-pretty', variants[props.variant], props.class)}>
    <p>
      The schedule is subject to change: streams can move or be cancelled. For updates, check the
      creators' socials or{' '}
      <a
        class={cn('font-semibold underline', props.variant === 'canvas' && 'text-on-canvas')}
        href="https://www.jinglejam.co.uk/"
        target="_blank"
        rel="noopener noreferrer"
      >
        jinglejam.co.uk
      </a>
      .
    </p>
    <Show when={props.variant === 'canvas'}>
      <p>
        This schedule is maintained by the community. Found an error or a missing stream? Use the
        contact info below or message <b>@ostof on Discord</b>. This is a community project, not
        associated with the Jingle Jam, the creators or their partners.
      </p>
    </Show>
  </div>
)
