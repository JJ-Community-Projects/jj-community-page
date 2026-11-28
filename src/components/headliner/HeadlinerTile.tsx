import {
  type Component,
  createEffect,
  createSignal,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import {
  CountdownChip,
  LiveRing,
  livePop,
} from '../yogs-pages/schedule/YogsStreamParts.tsx'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../lib/analytics.ts'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../ui/cn'
import { LiveBadge } from '../ui/Labels'
import { HeadlinerChannelLine } from './HeadlinerChannelLine.tsx'
import { HeadlinerDetailDialog } from './HeadlinerDetailDialog.tsx'
import { useHeadlinerState } from './useHeadlinerState.ts'
import { fitFontSize, fitsWidth, fitTitle } from './fitFontSize.ts'
import { createPointerParallax } from './pointerParallax.ts'

/** Label on the picture; its padding scales with the fitted font. */
const overlayLabel =
  'max-w-full bg-black/55 px-[0.5em] py-[0.2em] text-white backdrop-blur-sm'

/**
 * Desktop headliner tile: tinted black and white picture (colour on hover) with fitted title and
 * channel labels, start and countdown below. Its height is the stream's tile size.
 */
export const HeadlinerTile: Component<{ stream: YogsStream }> = (props) => {
  const stream = () => props.stream
  const { time, label, isLive, wentLive, showCountdown, ended, tileCountdown } =
    useHeadlinerState(stream)
  const modal = createModalSignal()
  const parallax = createPointerParallax()
  // A broken picture leaves the stream colour
  const [failed, setFailed] = createSignal(false)
  const picture = () => {
    const creator = stream().creators?.[0]
    return failed() ? undefined : (creator?.imageUrl ?? creator?.thumbnailUrl)
  }

  let pictureEl: HTMLSpanElement | undefined
  let titleEl: HTMLSpanElement | undefined
  let channelEl: HTMLSpanElement | undefined
  // Channel first: the title gets the height below it
  const fit = () => {
    if (channelEl?.isConnected) fitFontSize(channelEl, fitsWidth)
    if (titleEl?.isConnected && pictureEl) {
      const room =
        pictureEl.clientHeight -
        (channelEl?.isConnected ? channelEl.offsetHeight : 0)
      fitTitle(titleEl, room)
    }
  }
  onMount(() => {
    // The picture follows the tile, not the labels, so fitting can't loop
    const observer = new ResizeObserver(fit)
    if (pictureEl) observer.observe(pictureEl)
    void document.fonts?.ready.then(fit)
    onCleanup(() => observer.disconnect())
  })
  createEffect(
    on(() => [stream().title, stream().untitled, stream().creators], fit, {
      defer: true,
    }),
  )

  return (
    <>
      {/* Yogs tile cell (padding = gap), sized by tile size */}
      <div
        class="yogs-tile-cell flex min-h-0"
        style={{ flex: `${stream().size} 1 0` }}
      >
        <button
          type="button"
          class={cn(
            'group rounded-tile shadow-tile @container relative flex size-full flex-col gap-[calc(var(--yogs-rem)*0.25)] overflow-hidden p-[calc(var(--yogs-rem)*0.375)] text-left',
            'hover:shadow-tile-hover transition-[filter,box-shadow,scale] duration-200 hover:brightness-105 active:scale-[0.98]',
            focusRing,
            ended() && 'opacity-80',
            dataFill,
          )}
          style={dataColors(stream().color)}
          aria-label={label()}
          onPointerMove={parallax.onPointerMove}
          onPointerLeave={parallax.onPointerLeave}
          onClick={() => {
            logSlotClick(stream())
            modal.open()
          }}
        >
          <Show when={isLive()}>
            <LiveRing />
          </Show>
          <span
            ref={pictureEl}
            class="relative flex min-h-0 flex-1 flex-col justify-between rounded-[calc(var(--yogs-rem)*0.5)] bg-black/15 text-left"
          >
            <Show when={picture()}>
              {(src) => (
                // Clips the parallax; the labels sit outside it
                <span class="yogs-avatars absolute inset-0 overflow-hidden rounded-[calc(var(--yogs-rem)*0.5)]">
                  {/* Parallax: the 5% zoom leaves 2.5% a side for the 2% shift */}
                  <img
                    src={src()}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    class="absolute inset-0 size-full object-cover grayscale transition-[filter,transform] duration-300 ease-out [--ps:1] group-hover:grayscale-0 group-focus-visible:grayscale-0 motion-safe:group-hover:[--ps:1.05] motion-reduce:transition-none"
                    style={{
                      transform:
                        'translate(calc(var(--px, 0) * -2%), calc(var(--py, 0) * -2%)) scale(var(--ps))',
                    }}
                    onError={() => setFailed(true)}
                  />
                  {/* Stream-colour tint (hue only), off on hover / focus */}
                  <span
                    class="absolute inset-0 bg-(--tint) opacity-45 mix-blend-color transition-opacity duration-300 group-hover:opacity-0 group-focus-visible:opacity-0 motion-reduce:transition-none"
                    style={{ '--tint': stream().color }}
                    aria-hidden="true"
                  />
                </span>
              )}
            </Show>
            {/* Unclipped, so the labels set their own corners: channel top left, title bottom right */}
            <HeadlinerChannelLine
              ref={(el) => (channelEl = el)}
              stream={stream()}
              nowrap
              class={cn(
                overlayLabel,
                'relative self-start rounded-tl-[calc(var(--yogs-rem)*0.5)] rounded-br-[calc(var(--yogs-rem)*0.375)] text-[length:calc(var(--yogs-rem)*0.625)] leading-tight font-semibold uppercase',
              )}
            />
            <Show when={!stream().untitled}>
              <span
                ref={titleEl}
                class={cn(
                  overlayLabel,
                  'relative mt-auto max-w-1/2 self-end rounded-tl-[calc(var(--yogs-rem)*0.375)] rounded-br-[calc(var(--yogs-rem)*0.5)] p-[0.4em] text-right',
                  // Banner (fitTitle): full width, square top edge
                  'data-wide:w-full data-wide:max-w-full data-wide:rounded-tl-none data-wide:rounded-bl-[calc(var(--yogs-rem)*0.5)] data-wide:text-left',
                  'text-[length:calc(var(--yogs-rem)*0.6875)] leading-tight font-bold text-balance uppercase',
                )}
              >
                {stream().title}
              </span>
            </Show>
          </span>
          {/* One size for both, shrinking on narrow tiles (cqi) */}
          <span class="flex shrink-0 items-center justify-between gap-[0.25em] text-[length:min(calc(var(--yogs-rem)*0.625),8cqi)]">
            <CountdownChip
              color={stream().color}
              class="px-[0.5em] py-[calc(var(--yogs-rem)*0.125)]"
            >
              {time()}
            </CountdownChip>
            <Show when={isLive()}>
              <LiveBadge class={cn('shrink-0', wentLive() && livePop)} />
            </Show>
            <Show when={!isLive() && showCountdown()}>
              <CountdownChip
                color={stream().color}
                class="px-[0.5em] py-[calc(var(--yogs-rem)*0.125)]"
              >
                {tileCountdown()}
              </CountdownChip>
            </Show>
          </span>
        </button>
      </div>
      <HeadlinerDetailDialog stream={props.stream} modalSignal={modal} />
    </>
  )
}
