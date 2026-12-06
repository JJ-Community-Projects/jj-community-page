import { type Component, createMemo, createSignal } from 'solid-js'
import {
  buildUrl,
  ConfiguratorBody,
  type Currency,
  CurrencySelect,
  PreviewDataField,
  type PreviewDataMode,
  titleCase,
} from '../../overview/Common.tsx'
import { OVERLAY_FORMATS } from '../../overview/formats.ts'
import { useUser } from '../../../users/user-dashboard/providers/UserProvider.tsx'
import { Select } from '../../../../ui/Select'
import { Alert } from '../../../../ui/Status'
import type {
  DonationMatchAlignment,
  DonationMatchTheme,
} from './DonationMatchOverlay.tsx'

export const DonationMatchConfigurator: Component = () => {
  const { user } = useUser()
  const [theme, setTheme] = createSignal<DonationMatchTheme>('red')
  const [alignment, setAlignment] =
    createSignal<DonationMatchAlignment>('right')
  const [currency, setCurrency] = createSignal<Currency>('GBP')
  const [previewData, setPreviewData] = createSignal<PreviewDataMode>('test')

  const params = () => ({
    user: user?.tiltifySlug,
    theme: theme(),
    currency: currency(),
    alignment: alignment(),
  })
  const url = createMemo(() => buildUrl('/overlays/donation-match', params()))
  // The OBS link never carries `demo`
  const previewUrl = createMemo(() =>
    buildUrl('/overlays/donation-match', {
      ...params(),
      demo: previewData() === 'test',
    }),
  )

  return (
    <ConfiguratorBody
      description="Shows “2× Donation match” and the money matched so far while a donation match runs on your campaign, and nothing otherwise. A new match can take up to 10 minutes to appear; it disappears within about two minutes after it ends."
      format={OVERLAY_FORMATS['donation-match']}
      previewUrl={previewUrl()}
      linkUrl={user?.tiltifySlug ? url() : undefined}
      noLink={
        <Alert tone="info">
          The link needs your Tiltify fundraiser; your account has none.
        </Alert>
      }
    >
      <PreviewDataField
        value={previewData()}
        onChange={setPreviewData}
        help={
          <>
            Example shows a sample 2× match in this preview. With live data the
            preview stays empty while no match runs on your campaign. Your
            copied OBS link always shows live data.
          </>
        }
      />
      <Select
        label="Theme"
        showLabel
        options={['red', 'blue', 'black'] as DonationMatchTheme[]}
        value={theme()}
        onChange={setTheme}
        format={titleCase}
      />
      <CurrencySelect value={currency()} onChange={setCurrency} />
      <Select
        label="Alignment"
        showLabel
        options={['right', 'left'] as DonationMatchAlignment[]}
        value={alignment()}
        onChange={setAlignment}
        format={titleCase}
      />
    </ConfiguratorBody>
  )
}
