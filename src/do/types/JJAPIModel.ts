// TypeScript types for JingleJam data
export interface JJEvent {
  year: number;
  start: string;
  end: string;
}

export interface JJRaised {
  yogscast: number;
  fundraisers: number;
}

export interface JJCollections {
  redeemed: number;
  total: number;
}

export interface JJDonations {
  count: number;
}

export interface JJHistoryTotal {
  dollars: number;
  pounds: number;
}

export interface JJHistoryItem {
  year: number;
  total: JJHistoryTotal;
  donations: number;
}

export interface JJCause {
  id: string;
  name: string;
  logo: string;
  description: string;
  color?: string;
  url: string;
  donateUrl: string;
  raised: number;
  campaigns: number;
}

export interface JJUser {
  name: string;
  slug: string;
  avatar: string;
  url: string;
}

export interface JJCampaign {
  id: string;
  causeId: string | null;
  name: string;
  description: string;
  slug: string;
  url: string;
  startTime: string | null;
  raised: number;
  goal: number;
  // 'team_event' for a Tiltify team's campaign (its raised is the sum of its members' campaigns,
  // which the JJ API lists too; `user` is the team owner), else 'campaign'
  type?: string;
  team?: { name: string; slug: string; avatar: string; url: string } | null;
  user: JJUser;
}

export interface JJCampaigns {
  count: number;
  list: JJCampaign[];
}

export interface JingleJamResponse {
  date: string;
  event: JJEvent;
  dollarConversionRate: number;
  raised: number;
  collections: JJCollections;
  donations: number;
  history: JJHistoryItem[];
  causes: JJCause[];
  campaigns: JJCampaigns;
}

// One page of the tracker's `/api/campaigns` (F-04): `campaigns` is a plain array.
export interface JingleJamCampaignsResponse {
  campaigns: JJCampaign[];
  total: number;
  limit: number;
  offset: number;
}
