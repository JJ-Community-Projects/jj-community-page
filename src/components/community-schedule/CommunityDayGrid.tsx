import { type Component, createMemo, For, Show } from 'solid-js'
import {
  createCrossfade,
  useSwitchTransition,
} from '../yogs-pages/schedule/crossfade.ts'
import { useCommunitySchedule } from './CommunityScheduleProvider.tsx'
import { CommunityStreamTile } from './CommunityStreamTile.tsx'

/**
 * One day's tiles (the week view's tile) in one grid: as many columns as fit, in start order (during
 * the Jingle Jam finished streams last, as in the week view).
 */
export const CommunityDayGrid: Component = () => {
  const { day, orderedStreams, setDayTransition } = useCommunitySchedule()
  let list: HTMLDivElement | undefined
  useSwitchTransition(
    setDayTransition,
    createCrossfade(() => list),
  )
  // The clock ticks every second: a new list only when the day changes or a stream ends
  const streams = createMemo(() => orderedStreams(day()), undefined, {
    equals: (a, b) => a.length === b.length && a.every((s, i) => s === b[i]),
  })

  return (
    <div class="relative">
      <div ref={list}>
        <Show
          when={streams().length > 0}
          fallback={
            <p class="py-8 text-center text-sm text-white/70">
              No streams on this day.
            </p>
          }
        >
          <div class="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
            <For each={streams()}>
              {(stream) => <CommunityStreamTile stream={stream} />}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}
