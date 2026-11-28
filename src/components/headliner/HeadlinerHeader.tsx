import type { Component } from 'solid-js'
import { FaRegularCalendar, FaSolidChevronLeft, FaSolidChevronRight } from 'solid-icons/fa'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { ScheduleSettingsMenu } from '../yogs-pages/schedule/header/ScheduleSettingsMenu.tsx'
import { ScheduleFullscreenButton } from '../yogs-pages/schedule/header/ScheduleFullscreenButton.tsx'
import { HeadlinerCalendarDialog } from './HeadlinerCalendarDialog.tsx'
import { createModalSignal } from '../../lib/createModalSignal.ts'
import { Button, IconButton } from '../ui/Button'
import { cn, tileSurface } from '../ui/cn'

// The Yogs header row's controls (YogsScheduleHeader)
const control = 'size-full rounded-tile font-sans shadow-tile gap-[calc(var(--yogs-rem)*0.5)] px-(--yogs-rem) xl:text-(length:--yogs-rem)'
const weekArrow = 'size-[calc(var(--yogs-rem)*2)] text-[length:calc(var(--yogs-rem)*0.75)]'
const iconControl = 'size-auto h-full aspect-square rounded-tile font-sans'

/**
 * The Yogs schedule's header row: settings and the title card over the first four days, Export,
 * the week switch and full screen over the last two. No Yogs time (headliners aren't on the Yogs
 * clock) and no filter (one channel each).
 */
export const HeadlinerHeader: Component = () => {
  const { schedule, weekIndex, numberOfWeeks, nextWeek, prevWeek } = useYogsSchedule()
  const calendarModal = createModalSignal()
  const week = () => weekIndex() + 1
  return (
    <div class="yogs-header data-height grid w-full grid-cols-7">
      <div class="col-span-4 flex h-full">
        <div class="yogs-cell aspect-square h-full">
          <ScheduleSettingsMenu class="size-full" />
        </div>
        <div class="yogs-cell h-full min-w-0 flex-1">
          <div class={cn(tileSurface, 'font-babas flex size-full items-center px-[calc(var(--yogs-rem)*0.75)]')}>
            <p class="min-w-0 truncate text-(length:--yogs-header-text) leading-none">
              {schedule.title} | Week {week()}
            </p>
          </div>
        </div>
      </div>
      <div class="yogs-cell col-start-6 h-full">
        <Button variant="canvas" class={control} aria-haspopup="dialog" onClick={calendarModal.open}>
          <FaRegularCalendar class="size-(--yogs-rem)" />
          Export
        </Button>
        <HeadlinerCalendarDialog modalSignal={calendarModal} />
      </div>
      <div class="yogs-cell flex h-full flex-row gap-(--yogs-gap)">
        <div class="rounded-tile dark:bg-surface-strong text-fg shadow-tile flex h-full min-w-0 flex-1 items-center justify-between bg-white px-[calc(var(--yogs-rem)*0.25)] font-sans">
          <IconButton
            variant="ghost"
            size="sm"
            class={weekArrow}
            aria-label="Previous week"
            title="Previous week"
            disabled={numberOfWeeks() < 2}
            onClick={prevWeek}
          >
            <FaSolidChevronLeft />
          </IconButton>
          <span class="text-sm font-semibold whitespace-nowrap tabular-nums xl:text-(length:--yogs-rem)">
            <span class="sr-only">Week </span>
            {week()}/{numberOfWeeks()}
          </span>
          <IconButton
            variant="ghost"
            size="sm"
            class={weekArrow}
            aria-label="Next week"
            title="Next week"
            disabled={numberOfWeeks() < 2}
            onClick={nextWeek}
          >
            <FaSolidChevronRight />
          </IconButton>
        </div>
        <ScheduleFullscreenButton class={iconControl} />
      </div>
    </div>
  )
}
