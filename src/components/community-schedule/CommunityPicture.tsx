import { type Component, createSignal, Show } from 'solid-js'
import { cn } from '../ui/cn'

/**
 * The streamer's picture in black and white, tinted with the stream colour; colour on hover / focus
 * of the surrounding `group`. `parallax` follows --px / --py (pointerParallax.ts). A broken picture
 * leaves the background.
 */
export const CommunityPicture: Component<{
  src?: string
  color: string
  parallax?: boolean
  class?: string
}> = (props) => {
  const [failed, setFailed] = createSignal<string>()
  const src = () =>
    props.src && failed() !== props.src ? props.src : undefined
  return (
    <span class={cn('absolute inset-0 overflow-hidden', props.class)}>
      <Show when={src()}>
        {(url) => (
          <>
            {/* Parallax: the 5% zoom leaves 2.5% a side for the 2% shift */}
            <img
              src={url()}
              alt=""
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              class={cn(
                'absolute inset-0 size-full object-cover grayscale transition-[filter,transform] duration-300 ease-out group-hover:grayscale-0 group-focus-visible:grayscale-0 group-active:grayscale-0 motion-reduce:transition-none',
                props.parallax &&
                  '[--ps:1] motion-safe:group-hover:[--ps:1.05]',
              )}
              style={
                props.parallax
                  ? {
                      transform:
                        'translate(calc(var(--px, 0) * -2%), calc(var(--py, 0) * -2%)) scale(var(--ps))',
                    }
                  : undefined
              }
              onError={() => setFailed(url())}
            />
            {/* Stream-colour tint (hue only), off on hover / focus */}
            <span
              class="absolute inset-0 bg-(--tint) opacity-45 mix-blend-color transition-opacity duration-300 group-hover:opacity-0 group-focus-visible:opacity-0 group-active:opacity-0 motion-reduce:transition-none"
              style={{ '--tint': props.color }}
              aria-hidden="true"
            />
          </>
        )}
      </Show>
    </span>
  )
}
