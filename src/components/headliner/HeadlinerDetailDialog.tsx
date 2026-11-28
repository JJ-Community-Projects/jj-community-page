import { type Component, For, Show } from 'solid-js'
import { FaBrandsTwitch, FaBrandsYoutube, FaRegularCalendarPlus } from 'solid-icons/fa'
import { DateTime } from 'luxon'
import type { YogsCreator, YogsStream } from '../../lib/orpc/private/yogs/contract.ts'
import { createModalSignal, type ModalSignal } from '../../lib/createModalSignal.ts'
import { logCreatorFromSlotClick } from '../../lib/analytics.ts'
import { useYogsSchedule } from '../yogs-pages/schedule/provider/YogsScheduleProvider.tsx'
import { HeadlinerScheduleNotice } from './HeadlinerScheduleNotice.tsx'
import { YogsCreatorDialog } from '../yogs-pages/creators/YogsCreatorDialog.tsx'
import { YogsCreatorChip } from '../yogs-pages/creators/YogsCreatorChip.tsx'
import { sectionLabel } from '../features/schedules/common/StreamParticipants'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { headlinerChannel } from './headlinerChannel.ts'
import { downloadHeadlinerIcs, headlinerGoogleCalendarUrl } from './headlinerCalendar.ts'

interface HeadlinerDetailDialogProps {
  stream: YogsStream
  modalSignal: ModalSignal
}

/**
 * A headliner's details, in the Yogs dialog's layout: header band in the stream colour, the start
 * (their end is unknown), the countdown, description, "Watch live" on the first creator's channel,
 * the creators when there is more than the channel, calendar, and the schedule notice.
 * Only rendered while open, so always after mount.
 */
export const HeadlinerDetailDialog: Component<HeadlinerDetailDialogProps> = (props) => {
  const { now } = useYogsSchedule()
  const stream = () => props.stream
  const start = () => DateTime.fromJSDate(stream().start)
  const tbd = () => stream().timeTBD === true
  // Without a time there is nothing to count down to or put in a calendar
  const isBefore = () => !tbd() && start() > now()
  const channel = () => headlinerChannel(stream())

  const countdown = () => {
    const d = start().diff(now())
    return d.as('day') < 1 ? d.toFormat("hh'h' mm'm' ss's'") : d.toFormat("dd'd' hh'h' mm'm' ss's'")
  }

  // "Tue 1 Dec · 18:00 GMT+1", in the viewer's timezone and locale. A TBD stream's start is a
  // placeholder late in its day: its date is the listed (London) day, "time TBD"
  const day = (dt: DateTime) => dt.toLocaleString({ weekday: 'short', day: 'numeric', month: 'short' })
  const when = () =>
    tbd()
      ? `${day(start().setZone('Europe/London'))} · time TBD`
      : `${day(start())} · ${start().toLocaleString(DateTime.TIME_SIMPLE)} ${start().offsetNameShort ?? ''}`

  const creators = () =>
    [...(stream().creators ?? [])].sort((a, b) => a.name.localeCompare(b.name))

  const sanitize = (s: string) => s.replace(/[^A-Za-z0-9-_]+/g, '_').slice(0, 60)

  return (
    <Dialog
      open={props.modalSignal.isOpen()}
      onOpenChange={props.modalSignal.setOpen}
      title={stream().title}
      description={stream().subtitle || undefined}
      accent={stream().color}
      aside={<HeadlinerScheduleNotice variant="compact" />}
    >
      <div class="flex flex-col gap-4 text-sm">
        <div class="flex flex-col items-start gap-1">
          <p class="font-semibold">{when()}</p>
          <Show when={isBefore()}>
            <p class="text-fg-muted text-xs">
              Starts in <span class="font-medium tabular-nums">{countdown()}</span>
            </p>
          </Show>
        </div>

        <Show when={stream().description}>
          <p class="whitespace-pre-line">{stream().description}</p>
        </Show>

        <Show when={channel()}>
          {(link) => (
            <div class="flex flex-wrap gap-2">
              <Button
                href={link().url}
                target="_blank"
                rel="noopener noreferrer"
                size="sm"
                brand={link().twitch ? 'twitch' : 'youtube'}
              >
                <Show
                  when={link().twitch}
                  fallback={<><FaBrandsYoutube aria-hidden="true" /> Watch live on YouTube</>}
                >
                  <FaBrandsTwitch aria-hidden="true" /> Watch live on Twitch
                </Show>
              </Button>
            </div>
          )}
        </Show>

        {/* The only creator is the channel itself, already behind "Watch live" */}
        <Show when={creators().length > 1}>
          <section class="flex flex-col gap-1.5">
            <h3 class={sectionLabel}>Creators</h3>
            <div class="flex flex-wrap gap-1.5">
              <For each={creators()}>
                {(creator) => <StreamCreator creator={creator} stream={stream()} />}
              </For>
            </div>
          </section>
        </Show>

        <Show when={isBefore()}>
          <section class="flex flex-col gap-1.5">
            <h3 class={sectionLabel}>Add to calendar</h3>
            <div class="flex flex-wrap gap-2">
              <Button target="_blank" rel="noreferrer noopener" size="sm" href={headlinerGoogleCalendarUrl(stream())}>
                Add to Google Calendar <FaRegularCalendarPlus aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  downloadHeadlinerIcs(
                    `JJ_${start().toFormat('yyyyLLdd_HHmm')}_${sanitize(stream().title)}.ics`,
                    [stream()],
                  )
                }
              >
                Download .ics <FaRegularCalendarPlus aria-hidden="true" />
              </Button>
            </div>
          </section>
        </Show>
      </div>
    </Dialog>
  )
}

/** A creator chip that opens the creator dialog over this one (no filter on the headliner page). */
const StreamCreator: Component<{ creator: YogsCreator; stream: YogsStream }> = (props) => {
  const modal = createModalSignal()
  return (
    <>
      <YogsCreatorChip
        creator={props.creator}
        onClick={() => {
          modal.open()
          logCreatorFromSlotClick(props.creator, props.stream)
        }}
      />
      <YogsCreatorDialog creator={props.creator} modalSignal={modal} />
    </>
  )
}
