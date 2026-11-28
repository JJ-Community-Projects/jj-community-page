import { type Component, createResource, Match, Show, Switch } from 'solid-js'
import { orpcPrivate } from '../../lib/orpc/client.ts'
import type { FullCommunitySchedule } from '../../lib/orpc/private/jjData/contract.ts'
import { Alert, Spinner } from '../ui/Status'
import { Tile } from '../ui/Tile'
import { reviveOrpcJson, toCommunityDays } from './communityScheduleData.ts'
import {
  CommunityScheduleProvider,
  useCommunitySchedule,
} from './CommunityScheduleProvider.tsx'
import { CommunityScheduleHeader } from './CommunityScheduleHeader.tsx'
import { CommunityWeekGrid } from './CommunityWeekGrid.tsx'
import { CommunityDayGrid } from './CommunityDayGrid.tsx'

/**
 * Beta and prod always load the real schedule (jj.fullSchedule). Only on this machine (localhost,
 * where D1 is empty) the page loads the saved response in public/, which is not in git and not
 * uploaded (public/.assetsignore); `?data=live` there tries the API instead.
 */
const useTestData = () =>
  ['localhost', '127.0.0.1'].includes(location.hostname) &&
  new URLSearchParams(location.search).get('data') !== 'live'

const loadSchedule = async (): Promise<FullCommunitySchedule> => {
  if (!useTestData()) return orpcPrivate.jj.fullSchedule.call()
  const url = '/test-community-schedule.json'
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return reviveOrpcJson<FullCommunitySchedule>(await response.json())
}

/** Experimental community schedule: week grid and day grid of picture tiles (client-only). */
export const CommunityScheduleExperimental: Component = () => {
  const [schedule] = createResource(loadSchedule)
  const days = () => {
    const s = schedule()
    return s ? toCommunityDays(s) : undefined
  }

  return (
    <div class="flex w-full flex-col gap-3">
      <Switch>
        <Match when={schedule.error}>
          <Alert tone="danger">Failed to load the schedule.</Alert>
        </Match>
        <Match when={schedule.loading}>
          <Tile class="flex justify-center">
            <Spinner size="md" label="Loading the schedule…" />
          </Tile>
        </Match>
        <Match when={days()}>
          {(loaded) => (
            <Show
              when={loaded().length > 0}
              fallback={<Alert tone="info">No streams yet.</Alert>}
            >
              <CommunityScheduleProvider days={loaded()}>
                <Schedule />
              </CommunityScheduleProvider>
            </Show>
          )}
        </Match>
      </Switch>
    </div>
  )
}

const Schedule: Component = () => {
  const { view } = useCommunitySchedule()
  return (
    <div class="bg-schedule shadow-tile flex flex-col gap-3 rounded-[1.75rem] p-2 sm:p-3">
      <CommunityScheduleHeader />
      <Switch fallback={<CommunityDayGrid />}>
        <Match when={view() === 'week'}>
          <CommunityWeekGrid />
        </Match>
        <Match when={view() === 'agenda'}>
          <CommunityWeekGrid rows />
        </Match>
      </Switch>
    </div>
  )
}
