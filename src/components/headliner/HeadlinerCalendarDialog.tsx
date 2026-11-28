import { type Component, createSignal, For } from 'solid-js'
import { DateTime } from 'luxon'
import type { YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import type { ModalSignal } from '../../lib/createModalSignal.ts'
import { rangeFromData } from '../../lib/utils/rangeFromData.ts'
import { log } from '../../lib/analytics.ts'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { CheckMark } from '../yogs-pages/schedule/provider/ScheduleCreatorFilterButton.tsx'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { SearchField } from '../ui/Form'
import { Alert } from '../ui/Status'
import { DateDivider } from '../ui/Labels'
import { TileGroup } from '../ui/Tile'
import { cn, focusRing } from '../ui/cn'
import { downloadHeadlinerIcs } from './headlinerCalendar.ts'

/** Exports headliners as one .ics file; selected by stream, as several can start at once. */
export const HeadlinerCalendarDialog: Component<{
  modalSignal: ModalSignal
}> = (props) => {
  const { schedule, streams, days } = useYogsSchedule()
  const [selected, setSelected] = createSignal<YogsStream[]>([])
  const [search, setSearch] = createSignal('')

  const includes = (stream: YogsStream) => selected().includes(stream)
  const toggle = (stream: YogsStream) =>
    setSelected(
      includes(stream)
        ? selected().filter((s) => s !== stream)
        : [...selected(), stream],
    )

  // TBD streams can't go into a calendar
  const timed = () => streams().filter((s) => !s.timeTBD)

  const matches = (stream: YogsStream) => {
    if (stream.timeTBD) return false
    const q = search().toLowerCase()
    if (!q) return true
    return (
      stream.title.toLowerCase().includes(q) ||
      (stream.creators ?? []).some((c) => c.name.toLowerCase().includes(q))
    )
  }

  const allSelected = () => selected().length === timed().length
  const toggleAll = () =>
    setSelected(allSelected() ? [] : timed().filter(matches))

  const download = () => {
    const year = DateTime.fromJSDate(
      rangeFromData(schedule.streams)?.start ?? new Date(),
    ).year
    downloadHeadlinerIcs(`JJHeadliners${year}.ics`, selected())
    log('export_schedule', { schedule: schedule.title })
  }

  // Rendered only while open, so this is the viewer's offset
  const offset = () =>
    DateTime.fromJSDate(schedule.streams[0]?.start ?? new Date())
      .offsetNameShort

  return (
    <Dialog
      open={props.modalSignal.isOpen()}
      onOpenChange={props.modalSignal.setOpen}
      title="Export to calendar"
      description={`Pick streams, download one .ics file · times in ${offset()}`}
      footer={
        <>
          <p
            class="text-fg-muted mr-auto self-center text-sm tabular-nums"
            aria-live="polite"
          >
            {selected().length} selected
          </p>
          <Button variant="ghost" size="sm" onClick={toggleAll}>
            {allSelected() ? 'Deselect all' : 'Select all'}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={selected().length == 0}
            onClick={download}
          >
            Download .ics
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-3">
        <Alert class="text-xs">
          {`All ${timed().length} headliners with a start time (end times aren't known). `}
          <a
            class="font-semibold underline"
            href="https://support.google.com/calendar/answer/37118?co=GENIE.Platform%3DDesktop"
            target="_blank"
            rel="noopener noreferrer"
          >
            How to import an .ics into Google Calendar
          </a>
        </Alert>
        <div class="bg-surface-strong sticky -top-3 z-10 -mx-4 px-4 py-1">
          <SearchField
            label="Search streams or creators"
            placeholder="Search streams or creators"
            value={search()}
            onInput={setSearch}
          />
        </div>
        <For
          each={days().filter((day) => day.streams.some(matches))}
          fallback={
            <p class="text-fg-muted py-6 text-center text-sm">
              No stream matches “{search()}”.
            </p>
          }
        >
          {(day) => (
            <section class="flex flex-col gap-1.5">
              <DateDivider tone="tile">
                {DateTime.fromJSDate(
                  rangeFromData(day.streams)?.start ?? day.start,
                ).toFormat('EEE d MMM')}
              </DateDivider>
              <TileGroup
                pad="none"
                class="divide-line flex flex-col divide-y overflow-hidden"
              >
                <For each={day.streams.filter(matches)}>
                  {(stream) => (
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={includes(stream)}
                      class={cn(
                        'hover:bg-tint flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-sm transition-colors focus-visible:-outline-offset-2',
                        focusRing,
                      )}
                      onClick={() => toggle(stream)}
                    >
                      <span
                        class="h-5 w-1 shrink-0 rounded-full bg-(--stream-color)"
                        style={{ '--stream-color': stream.color }}
                        aria-hidden="true"
                      />
                      <span class="min-w-0 flex-1 truncate font-medium">
                        {stream.title}
                      </span>
                      <span class="text-fg-muted text-xs tabular-nums">
                        {DateTime.fromJSDate(stream.start).toLocaleString(
                          DateTime.TIME_SIMPLE,
                        )}
                      </span>
                      <CheckMark checked={includes(stream)} />
                    </button>
                  )}
                </For>
              </TileGroup>
            </section>
          )}
        </For>
      </div>
    </Dialog>
  )
}
