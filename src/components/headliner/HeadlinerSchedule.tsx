import type { Component } from 'solid-js'
import { YogsScheduleProvider } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { HeadlinerScheduleNotice } from './HeadlinerScheduleNotice.tsx'
import {
  type CompactYogsSchedule,
  expandYogsSchedule,
} from '../../lib/utils/compactYogsSchedule.ts'
import { HeadlinerGrid } from './HeadlinerGrid.tsx'
import { HeadlinerMobileSchedule } from './HeadlinerMobileSchedule.tsx'
import { HeadlinerFootnote } from './HeadlinerFootnote.tsx'
import '../yogs-pages/schedule/yogs-schedule.css'

interface HeadlinerScheduleProps {
  schedule: CompactYogsSchedule
}

/**
 * The headliner schedule (/community/headliner), on the Yogs schedule's provider (days, local time,
 * clock) and styles. Desktop: HeadlinerGrid; below 901px: HeadlinerMobileSchedule. Headliners show
 * their start only (the end is unknown) and link their own channel. Colours come from the content files.
 */
export const HeadlinerSchedule: Component<HeadlinerScheduleProps> = (props) => {
  const schedule = expandYogsSchedule(props.schedule)
  return (
    <YogsScheduleProvider schedule={schedule} creators={schedule.creators}>
      <div class="flex w-full flex-col items-center gap-4">
        {/* The same desktop / mobile switch (and scroll snap) as the Yogs schedule (yogs-schedule.css) */}
        <div class="desktop-schedule season-schedule flex w-full flex-col items-center">
          <HeadlinerGrid />
        </div>
        <div class="mobile-schedule w-full">
          <HeadlinerMobileSchedule />
        </div>
        <HeadlinerFootnote />
        <HeadlinerScheduleNotice variant="canvas" />
      </div>
    </YogsScheduleProvider>
  )
}
