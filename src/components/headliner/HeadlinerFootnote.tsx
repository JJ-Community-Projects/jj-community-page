import { type Component, Show } from 'solid-js'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { cn } from '../ui/cn'

/** "Times in CET · Updated …"; hidden until mounted (space kept). */
export const HeadlinerFootnote: Component = () => {
  const { schedule, toDateTime, mounted } = useYogsSchedule()
  const zone = () => toDateTime(schedule.start).offsetNameShort ?? ''
  return (
    <p
      class={cn(
        'text-on-canvas-muted text-center text-xs',
        !mounted() && 'invisible',
      )}
    >
      Times in {zone()}
      <Show when={schedule.updatedAt}>
        {(updatedAt) => (
          <>
            {' · Updated '}
            {toDateTime(updatedAt()).toLocaleString({
              year: 'numeric',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: 'numeric',
            })}
          </>
        )}
      </Show>
    </p>
  )
}
