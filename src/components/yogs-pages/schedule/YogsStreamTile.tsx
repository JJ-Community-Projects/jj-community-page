import {
  type Component,
  createEffect,
  createMemo,
  Index,
  on,
  onCleanup,
  onMount,
  Show,
} from 'solid-js'
import { YogsScheduleDetailDialog } from './YogsScheduleDetailDialog.tsx'
import { useCreatorFilter } from './provider/CreatorFilterProvider.tsx'
import type { YogsStream } from '../../../lib/orpc/private/yogs/contract.ts'
import { logSlotClick } from '../../../lib/analytics.ts'
import { createModalSignal } from '../../../lib/createModalSignal.ts'
import { cn, dataColors, dataFill, focusRing } from '../../ui/cn'
import { LiveBadge } from '../../ui/Labels'
import {
  CountdownChip,
  CreatorStack,
  LiveRing,
  livePop,
  StreamIcons,
  useStreamState,
} from './YogsStreamParts.tsx'
import { hasCampaigns } from '../../../lib/utils/withTiltifyCampaigns.ts'
import {
  AVATARS_MIN_SIZE,
  fitTitle,
  fittedBlockWidth,
  reserveCss,
  SUBTITLE_GAP,
  SUBTITLE_LEADING,
  SUBTITLE_SIZE,
  SUBTITLE_TRACKING,
  TITLE_LEADING,
  TITLE_TRACKING,
  type TitleFit,
} from './titleFit.ts'

interface YogsStreamTileProps {
  stream: YogsStream
  /** The stream above in the same day: a tile of the same colour is joined to it (yogs-schedule.css). */
  prev?: YogsStream
}

// Poster lines (titleFit.ts)
const lineStyle = 'whitespace-nowrap uppercase'

// Plain title without `titleLines`
const text = 'text-pretty font-bold uppercase'

const titleClass = (size: number, hasSubtitle: boolean) => {
  if (size === 1) return cn(text, 'line-clamp-1 text-(length:--yogs-rem) tracking-wide')
  if (size === 2) {
    return hasSubtitle
      ? cn(text, 'line-clamp-2 text-[length:calc(clamp(0.75rem,10.7cqi,var(--yogs-rem))*var(--fit,1))] tracking-wide')
      : cn(text, 'line-clamp-2 text-[length:calc(clamp(1rem,15.6cqi,var(--yogs-rem)*1.5)*var(--fit,1))] tracking-wide')
  }
  if (size === 3) return cn(text, 'text-[length:calc(clamp(0.875rem,15.2cqi,var(--yogs-rem)*1.5)*var(--fit,1))] tracking-widest')
  if (size === 4) return cn(text, 'line-clamp-3 text-[length:calc(clamp(0.875rem,15.2cqi,var(--yogs-rem)*1.5)*var(--fit,1))] tracking-widest')
  return cn(text, 'text-[length:calc(clamp(0.875rem,18.3cqi,var(--yogs-rem)*1.875)*var(--fit,1))] tracking-widest')
}

const subtitleClass = (size: number) =>
  size <= 2
    ? 'text-pretty uppercase leading-tight text-[length:calc(clamp(0.75rem,9.7cqi,var(--yogs-rem)*0.875)*var(--fit,1))] tracking-wide'
    : 'text-pretty uppercase leading-tight text-[length:calc(clamp(0.75rem,10.7cqi,var(--yogs-rem))*var(--fit,1))] tracking-widest'

/** Smallest `--fit`: below it the title gets hard to read, so the rest is cut as before. */
const MIN_FIT = 0.6
const FIT_STEP = 0.05

/** Centred text spilling out at the top or bottom, or a line wider than the tile */
const overflows = (el: HTMLElement) => {
  const first = el.firstElementChild
  const last = el.lastElementChild
  if (!first || !last) return false
  // Rects, not scrollHeight: that rounds
  const box = el.getBoundingClientRect()
  return (
    first.getBoundingClientRect().top < box.top - 1 ||
    last.getBoundingClientRect().bottom > box.bottom + 1 ||
    [...el.querySelectorAll('p')].some((p) => p.scrollWidth > p.clientWidth + 1)
  )
}

/**
 * Shrinks the tile's text in small steps until it fits. Only touches tiles that overflow; runs after
 * mount (so the server markup is unchanged) and again when the tile is resized or the webfont loads.
 */
const fitText = (el: HTMLElement) => {
  let fit = 1
  el.style.setProperty('--fit', '1')
  while (fit > MIN_FIT && overflows(el)) {
    fit = Math.max(MIN_FIT, fit - FIT_STEP)
    el.style.setProperty('--fit', fit.toFixed(2))
  }
}

// The shared LiveBadge's text-xxs, padding, gap and dot in --yogs-rem, so it grows with the tile
const liveBadgeSize =
  'text-[length:calc(var(--yogs-rem)*0.625)]/[1.2] gap-[calc(var(--yogs-rem)*0.25)] px-[calc(var(--yogs-rem)*0.5)] py-[calc(var(--yogs-rem)*0.125)] [&>span]:size-[calc(var(--yogs-rem)*0.375)]'

// Keep in step with CHIP_GAP_REM and countdownRem (titleFit.ts)
const chipGap = 'mt-[calc(var(--yogs-rem)*0.125)]'

const countdownSize = (size: number) =>
  size <= 2
    ? 'text-[length:calc(var(--yogs-rem)*0.5625)]/[1.222]'
    : 'text-[length:calc(var(--yogs-rem)*0.6875)]/[1.364]'

export const YogsStreamTile: Component<YogsStreamTileProps> = (props) => {
  const modal = createModalSignal()

  const { isSlotPartOfFilter } = useCreatorFilter()
  const { isLive, wentLive, showCountdown, ended, isTBA, countdown, label } = useStreamState(
    () => props.stream,
  )

  const stream = () => props.stream
  const title = () => stream().title
  const subtitle = () => stream().subtitle
  const tileSize = () => stream().size
  const color = () => stream().color
  // VODs exist after the start only
  const showVods = () =>
    tileSize() > 1 && !showCountdown() && !!stream().vods?.length
  // The top icon row (reserved space, RESERVE_REM.top): VODs and/or the Tiltify logo
  const showIcons = () => tileSize() > 1 && (showVods() || hasCampaigns(stream()))
  // Filtered-out tiles stay clickable and focusable, only dimmed
  const dimmed = () => !isSlotPartOfFilter(stream())
  // Connector to the same-coloured tile above
  const join = () => {
    const prev = props.prev
    if (!prev || prev.color !== color()) return undefined
    if (!isSlotPartOfFilter(prev) !== dimmed()) return undefined
    if (dimmed()) return 'dimmed'
    return ended() ? 'ended' : 'on'
  }

  const showLive = () => isLive() && tileSize() > 1
  const showAvatars = () => tileSize() >= AVATARS_MIN_SIZE && !!stream().creators?.length

  const fit = createMemo(() => {
    const lines = stream().titleLines
    return tileSize() > 1 && lines?.length ? fitTitle(lines, subtitle()) : undefined
  })
  const blockWidth = (poster: TitleFit) =>
    fittedBlockWidth(
      poster,
      reserveCss({
        size: tileSize(),
        avatars: showAvatars(),
        countdown: showCountdown(),
        live: showLive(),
      }),
    )

  let content!: HTMLDivElement
  onMount(() => {
    const observer = new ResizeObserver(() => fitText(content))
    observer.observe(content)
    onCleanup(() => observer.disconnect())
    void document.fonts.ready.then(() => fitText(content))
  })
  // The live badge and the countdown chip take room too; a week switch reuses the tile for another
  // stream, and fitting right away puts the fitted text into the switch's new snapshot
  createEffect(
    on([isLive, showCountdown, title, subtitle, tileSize, showVods], () => fitText(content), {
      defer: true,
    }),
  )

  return (
    <>
      <div
        class="yogs-tile-cell yogs-join"
        data-join={join()}
        // On the cell for the connector
        style={{
          height: `calc(${tileSize()} * var(--yogs-unit))`,
          ...dataColors(color()),
        }}
      >
        {/* A TBA tile stays a <button> (slotMorph finds tiles by it), disabled: no hover, no dialog */}
        <button
          type="button"
          disabled={isTBA()}
          class={cn(
            'rounded-tile yogs-tile relative flex size-full flex-col items-center justify-center overflow-hidden p-[calc(var(--yogs-rem)*0.25)] text-center',
            'transition-[filter,box-shadow,opacity,scale] duration-200',
            !isTBA() &&
              'hover:shadow-tile-hover hover:brightness-105 active:scale-[0.98]',
            // White on the canvas reads better than accent next to the data colours; focus undims
            focusRing,
            'focus-visible:outline-white',
            dimmed() ? 'opacity-40 saturate-0' : ended() && 'opacity-80',
            'focus-visible:opacity-100 focus-visible:saturate-100',
            dataFill,
          )}
          aria-label={label()}
          onClick={() => {
            if (isTBA()) return
            logSlotClick(stream())
            modal.open()
          }}
        >
          <Show when={isLive()}>
            <LiveRing />
          </Show>
          <div
            ref={content}
            data-slot-text
            class={cn(
              'flex min-h-0 w-full flex-1 flex-col items-center justify-center gap-0',
              // The VOD icon row (RESERVE_REM.top), shown or not
              tileSize() > 1 && 'mt-[calc(var(--yogs-rem)*0.75)]',
            )}
            style={{ '--block': fit() ? blockWidth(fit()!) : undefined }}
          >
            <Show
              when={fit()}
              fallback={
                <>
                  {/* After the size class: cn drops a leading-* that comes before a text size */}
                  <p class={cn(titleClass(tileSize(), !!subtitle()), 'leading-tight')}>{title()}</p>
                  <Show when={subtitle() && tileSize() > 1}>
                    <p class={subtitleClass(tileSize())}>{subtitle()}</p>
                  </Show>
                </>
              }
            >
              {(poster) => (
                <>
                  <Index each={poster().lines}>
                    {(line) => (
                      <p
                        class={lineStyle}
                        style={{
                          'font-size': `calc(var(--block) / ${line().em.toFixed(4)} * var(--fit, 1))`,
                          'line-height': TITLE_LEADING,
                          'letter-spacing': `${TITLE_TRACKING}em`,
                        }}
                      >
                        {line().text}
                      </p>
                    )}
                  </Index>
                  <Show when={poster().subtitleLines.length}>
                    <div
                      style={{
                        'font-size': `calc(${SUBTITLE_SIZE * 100}cqi * var(--fit, 1))`,
                        'margin-top': `${SUBTITLE_GAP}em`,
                      }}
                    >
                      <Index each={poster().subtitleLines}>
                        {(line) => (
                          <p
                            class={lineStyle}
                            style={{
                              'line-height': SUBTITLE_LEADING,
                              'letter-spacing': `${SUBTITLE_TRACKING}em`,
                            }}
                          >
                            {line()}
                          </p>
                        )}
                      </Index>
                    </div>
                  </Show>
                </>
              )}
            </Show>
          </div>
          {/* Bottom of the tile */}
          <Show when={showLive() || showCountdown() || showAvatars()}>
            <div class="flex shrink-0 flex-col items-center">
              <Show when={showLive()}>
                <LiveBadge class={cn(liveBadgeSize, chipGap, wentLive() && livePop)} />
              </Show>
              <Show when={showCountdown()}>
                <CountdownChip color={color()} class={cn(countdownSize(tileSize()), chipGap)}>
                  {countdown()}
                </CountdownChip>
              </Show>
              <Show when={showAvatars()}>
                <CreatorStack
                  creators={stream().creators!}
                  max={5}
                  class="yogs-avatars pt-[calc(var(--yogs-rem)*0.125)] pb-[calc(var(--yogs-rem)*0.125)]"
                />
              </Show>
            </div>
          </Show>
          <Show when={showIcons()}>
            <StreamIcons
              stream={props.stream}
              vods={showVods()}
              class="yogs-vods absolute top-[calc(var(--yogs-rem)*0.25)] right-[calc(var(--yogs-rem)*0.375)]"
            />
          </Show>
        </button>
      </div>
      <Show when={!isTBA()}>
        <YogsScheduleDetailDialog stream={props.stream} modalSignal={modal} />
      </Show>
    </>
  )
}
