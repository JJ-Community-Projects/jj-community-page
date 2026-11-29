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
import { useGridSnap } from '../yogs-pages/schedule/gridSnap.ts'

interface HeadlinerScheduleProps {
  schedule: CompactYogsSchedule
}

/** /community/headliner on the Yogs provider and styles: grid on desktop, cards on mobile. */
export const HeadlinerSchedule: Component<HeadlinerScheduleProps> = (props) => {
  const schedule = expandYogsSchedule(props.schedule)
  useGridSnap()
  return (
    <YogsScheduleProvider schedule={schedule} creators={schedule.creators}>
      <div class="flex w-full flex-col items-center gap-4">
        {/* Yogs desktop / mobile switch (yogs-schedule.css); grid snap: gridSnap.ts */}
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
