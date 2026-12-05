import type { DurableIteratorObject } from '@orpc/experimental-durable-iterator'
import type { DonationReaderEvent } from '../../lib/schema/donationReader.ts'

/** The campaign channel's event type, for the oRPC contract (which never imports the DO class). */
export interface IDonationReaderCampaign extends DurableIteratorObject<DonationReaderEvent> {}
