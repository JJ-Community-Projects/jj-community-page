import { type Component, createSignal, For, onMount } from 'solid-js'
import { Popover } from '@kobalte/core/popover'
import { FaSolidGear } from 'solid-icons/fa'
import { cn, focusRing } from '../../../ui/cn'
import { Checkbox, fieldClass, Segmented } from '../../../ui/Form'
import { type ScheduleZone, useYogsSchedule } from '../provider/YogsScheduleProvider.tsx'

/**
 * Desktop grid settings. A setting that is off is stored as 'off' under its key and mirrored to
 * `data-<key>="off"` on <html>, where yogs-schedule.css hides the part. The inline script in
 * Head.astro applies the same keys before the first paint.
 */
const settings = [
  { key: 'yogs-bg', label: 'Show background' },
  { key: 'yogs-motion', label: 'Animate background' },
  { key: 'yogs-avatars', label: 'Show avatars' },
  { key: 'yogs-transitions', label: 'Animate week switch' },
] as const

type SettingKey = (typeof settings)[number]['key']

const isOn = (key: SettingKey) => {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}

const apply = (key: SettingKey, on: boolean) => {
  if (on) document.documentElement.removeAttribute(`data-${key}`)
  else document.documentElement.setAttribute(`data-${key}`, 'off')
}

const panel =
  'rounded-group bg-surface-strong shadow-tile-hover ring-line z-50 flex origin-(--kb-popover-content-transform-origin) flex-col gap-3 p-3 font-sans ring-1 outline-none motion-safe:data-expanded:animate-menu-in motion-reduce:data-expanded:animate-fade-in data-closed:animate-menu-out'

const TimesToggle: Component = () => {
  const { zone, setZone } = useYogsSchedule()
  return (
    <div class="flex flex-col gap-1.5">
      <span class={fieldClass.label} aria-hidden="true">
        Times
      </span>
      <Segmented
        label="Times"
        class="w-full"
        options={[
          { value: 'local', label: 'Your Time' },
          { value: 'london', label: 'Yogs Time' },
        ]}
        value={zone()}
        onChange={(value) => setZone(value as ScheduleZone)}
      />
    </div>
  )
}

/** Square gear button in the grid's header row, with a popover of the grid settings. */
export const ScheduleSettingsMenu: Component<{ class?: string }> = (props) => {
  const [state, setState] = createSignal<Record<SettingKey, boolean>>({
    'yogs-bg': true,
    'yogs-motion': true,
    'yogs-avatars': true,
    'yogs-transitions': true,
  })

  // Read after mount (the server knows no storage); also covers pages without Head.astro (embed)
  onMount(() => {
    const stored = {
      'yogs-bg': isOn('yogs-bg'),
      'yogs-motion': isOn('yogs-motion'),
      'yogs-avatars': isOn('yogs-avatars'),
      'yogs-transitions': isOn('yogs-transitions'),
    }
    setState(stored)
    for (const { key } of settings) apply(key, stored[key])
  })

  const toggle = (key: SettingKey, on: boolean) => {
    setState((s) => ({ ...s, [key]: on }))
    apply(key, on)
    try {
      if (on) localStorage.removeItem(key)
      else localStorage.setItem(key, 'off')
    } catch {
      // Storage blocked: the choice holds until the next page load
    }
  }

  return (
    <Popover placement="bottom-start" gutter={4}>
      <Popover.Trigger
        aria-label="Schedule settings"
        title="Schedule settings"
        class={cn(
          'rounded-tile text-fg shadow-tile hover:bg-surface dark:bg-surface-strong flex cursor-pointer items-center justify-center bg-white transition-colors',
          focusRing,
          props.class,
        )}
      >
        <FaSolidGear class="size-(--yogs-rem)" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content aria-label="Schedule settings" class={panel}>
          <TimesToggle />
          <div class="border-line border-t" />
          <div class="flex flex-col gap-2">
            <For each={settings}>
              {(setting) => (
                <Checkbox
                  label={setting.label}
                  checked={state()[setting.key]}
                  onChange={(on) => toggle(setting.key, on)}
                  // Without the background there is nothing to animate
                  disabled={setting.key === 'yogs-motion' && !state()['yogs-bg']}
                />
              )}
            </For>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )
}

/** Round gear button left of Filter in the mobile list; the display settings only apply to the grid. */
export const MobileScheduleSettingsMenu: Component = () => (
  <Popover placement="bottom-start" gutter={4}>
    <Popover.Trigger
      aria-label="Schedule settings"
      title="Schedule settings"
      class={cn(
        'text-fg shadow-tile hover:bg-surface dark:bg-surface-strong flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white transition-colors',
        focusRing,
      )}
    >
      <FaSolidGear class="size-4" aria-hidden="true" />
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content aria-label="Schedule settings" class={panel}>
        <TimesToggle />
      </Popover.Content>
    </Popover.Portal>
  </Popover>
)
