import { type Component, For, Show } from 'solid-js'
import {
  FaBrandsTwitch,
  FaBrandsYoutube,
  FaRegularCalendarPlus,
} from 'solid-icons/fa'
import { DateTime } from 'luxon'
import type { ModalSignal } from '../../lib/createModalSignal.ts'
import {
  sectionLabel,
  StreamParticipants,
} from '../features/schedules/common/StreamParticipants'
import { UserPill } from '../common/UserPill'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Labels'
import type { CommunityStream } from './communityScheduleData.ts'
import { useCommunitySchedule } from './CommunityScheduleProvider.tsx'
import {
  communityGoogleCalendarUrl,
  downloadCommunityIcs,
} from './communityCalendar.ts'

/**
 * A community stream's details in the headliner dialog layout: time range, countdown, description,
 * tags, "Watch live", streamer, participants and calendar. Rendered only while open.
 */
export const CommunityStreamDialog: Component<{
  stream: CommunityStream
  modalSignal: ModalSignal
}> = (props) => {
  const { now, formatRange } = useCommunitySchedule()
  const stream = () => props.stream
  const start = () => DateTime.fromJSDate(stream().start)
  const isBefore = () => !stream().tbd && start() > now()

  const countdown = () => {
    const d = start().diff(now())
    return d.as('day') < 1
      ? d.toFormat("hh'h' mm'm' ss's'")
      : d.toFormat("dd'd' hh'h' mm'm' ss's'")
  }

  // "Tue 1 Dec · 10:30 – 14:00 GMT"
  const when = () => {
    const day = start().toLocaleString({
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    })
    return stream().tbd
      ? `${day} · time TBD`
      : `${day} · ${formatRange(stream().start, stream().end)} ${start().offsetNameShort ?? ''}`
  }

  const sanitize = (s: string) =>
    s.replace(/[^A-Za-z0-9-_]+/g, '_').slice(0, 60)

  return (
    <Dialog
      open={props.modalSignal.isOpen()}
      onOpenChange={props.modalSignal.setOpen}
      title={stream().title}
      description={stream().subtitle || undefined}
      accent={stream().color}
    >
      <div class="flex flex-col gap-4 text-sm">
        <div class="flex flex-col items-start gap-1">
          <p class="font-semibold">{when()}</p>
          <Show when={isBefore()}>
            <p class="text-fg-muted text-xs">
              Starts in{' '}
              <span class="font-medium tabular-nums">{countdown()}</span>
            </p>
          </Show>
        </div>

        <Show when={stream().description}>
          <p class="whitespace-pre-line">{stream().description}</p>
        </Show>

        <Show when={stream().tags.length > 0}>
          <div class="flex flex-wrap gap-1.5">
            <For each={stream().tags}>
              {(tag) => (
                <Chip size="sm" color={tag.color}>
                  {tag.name}
                </Chip>
              )}
            </For>
          </div>
        </Show>

        <Show when={stream().channel}>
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
                  fallback={
                    <>
                      <FaBrandsYoutube aria-hidden="true" /> Watch live on
                      YouTube
                    </>
                  }
                >
                  <FaBrandsTwitch aria-hidden="true" /> Watch live on Twitch
                </Show>
              </Button>
            </div>
          )}
        </Show>

        <Show when={stream().owner}>
          {(owner) => (
            <section class="flex flex-col gap-1.5">
              <h3 class={sectionLabel}>Streamer</h3>
              <div class="flex flex-wrap gap-1.5">
                <UserPill user={owner()} />
              </div>
            </section>
          )}
        </Show>

        <StreamParticipants participants={stream().participants} />

        <Show when={isBefore()}>
          <section class="flex flex-col gap-1.5">
            <h3 class={sectionLabel}>Add to calendar</h3>
            <div class="flex flex-wrap gap-2">
              <Button
                target="_blank"
                rel="noreferrer noopener"
                size="sm"
                href={communityGoogleCalendarUrl(stream())}
              >
                Add to Google Calendar{' '}
                <FaRegularCalendarPlus aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  downloadCommunityIcs(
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
