import { type Component, Show } from 'solid-js'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { cn } from '../ui/cn'

/**
 * "Updated …" (the headers show the timezone); hidden until mounted (space kept), as the date switches
 * to the viewer's timezone then.
 */
export const HeadlinerFootnote: Component = () => {
  const { schedule, toDateTime, mounted } = useYogsSchedule()
  return (
    <Show when={schedule.updatedAt}>
      {(updatedAt) => (
        <p
          class={cn(
            'text-on-canvas-muted text-center text-xs',
            !mounted() && 'invisible',
          )}
        >
          Updated{' '}
          {toDateTime(updatedAt()).toLocaleString({
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
          })}
        </p>
      )}
    </Show>
  )
}
