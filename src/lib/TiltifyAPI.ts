import type { APIContext } from 'astro'
import type { AstroContext } from './AstroContext.ts'
import { DateTime } from 'luxon'
import { tokens } from './db/schema/auth-schema.ts'
import { and, eq, type InferSelectModel } from 'drizzle-orm'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import { TiltifyTokenCache } from './db/cache/TiltifyTokenCache.ts'

export type TiltifyToken = {
  accessToken: string
  createdAt: string
  expiresIn: number
  refreshToken: string
  scope: string
  tokenType: string
}

export type RawTiltifyToken = {
  access_token: string
  created_at: string
  expires_in: number
  refresh_token: string
  scope: string
  token_type: string
}

// Define types for the Tiltify user response
export interface TiltifyImage {
  alt: string
  height: number
  src: string
  width: number
}

export interface TiltifySocial {
  discord?: string
  facebook?: string
  instagram?: string
  snapchat?: string
  tiktok?: string
  twitch?: string
  twitter?: string
  website?: string
  youtube?: string
}

export interface TiltifyMonetaryValue {
  currency: string
  value: string
}

export interface TiltifyUserData {
  avatar: TiltifyImage
  description: string
  id: string
  legacy_id: number
  slug: string
  social: TiltifySocial
  total_amount_raised: TiltifyMonetaryValue
  url: string
  username: string
}

export interface TiltifyUserResponse {
  data: TiltifyUserData
}

export interface TiltifyCampaignAvatar {
  alt: string
  height: number
  src: string
  width: number
}

export interface TiltifyCampaignSocial {
  discord?: string
  facebook?: string
  instagram?: string
  snapchat?: string
  tiktok?: string
  twitch?: string
  twitter?: string
  website?: string
  youtube?: string
}

export interface TiltifyCampaignTotalAmountRaised {
  currency: string
  value: string
}

export interface TiltifyCampaignData {
  avatar: TiltifyCampaignAvatar
  description: string
  id: string
  legacy_id: number
  name: string
  slug: string
  social: TiltifyCampaignSocial
  total_amount_raised: TiltifyCampaignTotalAmountRaised
  url: string
}

export interface TiltifyCampaignMetadata {
  after: string | null
  before: string | null
  limit: number
}

export interface TiltifyCampaignsResponse {
  data: TiltifyCampaignData[]
  metadata: TiltifyCampaignMetadata
}

// Raw wire shape (snake_case) of GET /campaigns/{id}/donation_matches — only the
// fields we read. Don't cast to the generated camelCase DonationMatch model:
// the raw JSON never has `startsAt`.
// `starts_at` is NOT the start: on live data it equals `ends_at` (the match
// deadline, creation + ~13 d). `inserted_at` is when the match was created,
// i.e. when it started.
export interface TiltifyDonationMatch {
  active: boolean
  inserted_at: string | null
}

export interface TiltifyDonationMatchesResponse {
  data: TiltifyDonationMatch[] | null
}

export interface TiltifyErrorFields {
  [key: string]: string[]
}

export interface TiltifyError {
  fields: TiltifyErrorFields | null
  message: string
  status: number
}

export interface TiltifyErrorResponse {
  error: TiltifyError
}

export class TiltifyAPI {
  private env: Env
  private db: DrizzleD1Database
  private tokenCache: TiltifyTokenCache

  constructor(env: Env) {
    this.env = env
    this.db = drizzle(env.DB)
    this.tokenCache = new TiltifyTokenCache(env)
  }

  async saveTokenToDB(userId: number, token: TiltifyToken) {
    // user id and lifetime only, never the tokens (F-31)
    console.log('saveTokenToDB', userId, 'expiresIn', token.expiresIn)
    return this.db
      .insert(tokens)
      .values({
        userId: userId,
        provider: 'tiltify',
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        expiresAt: new Date(Date.now() + token.expiresIn * 1000),
      })
      .onConflictDoUpdate({
        target: [tokens.userId, tokens.provider],
        set: {
          accessToken: token.accessToken,
          refreshToken: token.refreshToken,
          expiresAt: new Date(Date.now() + token.expiresIn * 1000),
        },
      })
      .returning()
  }

  getTokenFromDB(userId: number) {
    return this.db
      .select()
      .from(tokens)
      .where(and(eq(tokens.userId, userId), eq(tokens.provider, 'tiltify')))
      .get()
  }

  isTokenValid(token: InferSelectModel<typeof tokens>): boolean {
    const now = DateTime.now()
    const expiresAt = DateTime.fromJSDate(token.expiresAt)
    return now < expiresAt
  }

  /**
   * Gets a Tiltify token from an authorization code
   * @example
   * {
   *   "access_token": "ab6a592346444dea97170837e104d8a5ab6a592346444dea97170837e104d8a5",
   *   "created_at": "2023-01-27T19:32:03Z",
   *   "expires_in": 7200,
   *   "refresh_token": "njjjytm3otetmgrjmi00yjawlwe4zgytzjixy2mzm2y3njawcg121231999393a3",
   *   "scope": "public",
   *   "token_type": "bearer"
   * }
   */
  async getTokenFromCode(ctx: APIContext): Promise<TiltifyToken | null> {
    const TILTIFY_CLIENT_ID = this.env.TILTIFY_CLIENT_ID
    const TILTIFY_SECRET = this.env.TILTIFY_SECRET
    const url = new URL(ctx.request.url)
    const code = url.searchParams.get('code')
    const redirectUri = new URL('/api/auth/tiltify/callback/', ctx.request.url)
    const body = {
      grant_type: 'authorization_code',
      client_id: TILTIFY_CLIENT_ID,
      client_secret: TILTIFY_SECRET,
      redirect_uri: redirectUri.toString(),
      code: code,
    }
    const tokenRes = await fetch('https://v5api.tiltify.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!tokenRes.ok) {
      return null
    } else {
      const token: any = await tokenRes.json()
      return {
        accessToken: token.access_token,
        createdAt: token.created_at,
        expiresIn: token.expires_in,
        refreshToken: token.refresh_token,
        scope: token.scope,
        tokenType: token.token_type,
      }
    }
  }

  async getTokenFromContext(ctx: AstroContext): Promise<string | null> {
    return this.getTokenFromLocals(ctx.locals)
  }

  async getTokenFromLocals(locals: App.Locals): Promise<string | null> {
    const { session, user } = locals
    if (!session || !user) {
      return null
    }

    const tokenFromCache = await this.tokenCache.getToken(session.id)

    if (tokenFromCache) {
      return tokenFromCache
    }

    const tokenFromDB = await this.getTokenFromDB(user.id)
    // never the row itself: it holds the access and refresh token (F-31)
    console.log(
      'tokenFromDB',
      user.id,
      tokenFromDB ? `expiresAt ${tokenFromDB.expiresAt.toISOString()}` : 'none',
    )
    if (!tokenFromDB) {
      return null
    }

    if (this.isTokenValid(tokenFromDB)) {
      await this.tokenCache.storeTokenFromDB(session.id, tokenFromDB)
      return tokenFromDB.accessToken
    }

    const tiltifyToken = await this.getNewToken(tokenFromDB.refreshToken)

    console.log('tiltifyToken refreshed', user.id, tiltifyToken !== null) // (F-31)

    if (!tiltifyToken) {
      return null
    }

    await this.saveTokenToDB(user.id, tiltifyToken)
    await this.tokenCache.storeToken(session.id, tiltifyToken)

    return tiltifyToken.accessToken
  }

  /**
   * Calls: https://v5api.tiltify.com/api/public/current-user
   * @example
   * {
   *   "data": {
   *     "avatar": {
   *       "alt": "Short image description used as alternative text.",
   *       "height": 200,
   *       "src": "https://tiltify.com/images/example.jpg",
   *       "width": 200
   *     },
   *     "description": "Professional twitch streamer who likes charity!",
   *     "id": "be0e3b3c-133c-4276-a3c0-7c9af6a32c0f",
   *     "legacy_id": 666497957,
   *     "slug": "username",
   *     "social": {
   *       "discord": "https://discord.gg/tiltify",
   *       "facebook": "tiltify",
   *       "instagram": "tiltify",
   *       "snapchat": "tiltify",
   *       "tiktok": "tilitfy",
   *       "twitch": "tilitfy",
   *       "twitter": "tiltify",
   *       "website": "https://tiltify.com",
   *       "youtube": "UCWcPgWbuWuJX5rHWm6Kb4Vw"
   *     },
   *     "total_amount_raised": {
   *       "currency": "USD",
   *       "value": "182.32"
   *     },
   *     "url": "https://tiltify.com/@username",
   *     "username": "UserName"
   *   }
   * }
   */
  async getUser(accessToken: string): Promise<TiltifyUserResponse | null> {
    try {
      const response = await fetch(
        'https://v5api.tiltify.com/api/public/current-user',
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
        },
      )

      if (!response.ok) {
        console.error('getTiltifyUser error:', await response.json())
        return null
      }

      return response.json()
    } catch (error) {
      console.error('Error fetching Tiltify user:', error)
      return null
    }
  }

  // The HTTP status on failure (0: no response or an unreadable body), so the caller can count
  // failures by cause. Error bodies aren't read: a 429 or 5xx page need not be JSON (F-104).
  async getUserBySlug(
    slug: string,
    token: string,
  ): Promise<
    { ok: true; user: TiltifyUserResponse } | { ok: false; status: number }
  > {
    try {
      const resp = await fetch(
        `https://v5api.tiltify.com/api/public/users/by/slug/${encodeURIComponent(slug)}`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        },
      )
      if (!resp.ok) {
        await resp.body?.cancel()
        return { ok: false, status: resp.status }
      }
      return { ok: true, user: (await resp.json()) as TiltifyUserResponse }
    } catch {
      return { ok: false, status: 0 }
    }
  }

  async getUserById(
    id: string,
    token?: string | null,
  ): Promise<TiltifyUserResponse | null> {
    if (!token) {
      token = await this.getAppToken()
    }
    if (!token) {
      return null
    }
    const resp = await fetch(
      `https://v5api.tiltify.com/api/public/users/${id}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
      },
    )
    if (!resp.ok) {
      const b = await resp.json()
      console.error('getUserById error:', id, b)
      return null
    }
    return resp.json() as Promise<TiltifyUserResponse>
  }

  // Active donation matches for one campaign. Returns null on any failure
  // (token, network, non-OK) so callers can distinguish "fetch failed" from
  // "campaign has no active matches" (an OK response with an empty data array).
  async getCampaignDonationMatches(
    campaignId: string,
    token?: string | null,
  ): Promise<TiltifyDonationMatchesResponse | null> {
    if (!token) {
      token = await this.getAppToken()
    }
    if (!token) {
      return null
    }
    try {
      const resp = await fetch(
        `https://v5api.tiltify.com/api/public/campaigns/${campaignId}/donation_matches?status=active&limit=100`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        },
      )
      // Team campaigns (`team_event`, tiltify.com/+team/…) and auctions have
      // no campaign donation_matches endpoint; Tiltify answers 404. They can't
      // carry a match we can see, so treat it as "no matches", not a failure.
      if (resp.status === 404) {
        return { data: [] }
      }
      if (!resp.ok) {
        console.error(
          'getCampaignDonationMatches error:',
          campaignId,
          resp.status,
        )
        return null
      }
      return (await resp.json()) as TiltifyDonationMatchesResponse
    } catch (error) {
      console.error('getCampaignDonationMatches error:', campaignId, error)
      return null
    }
  }

  async getAppToken() {
    const tokenFromCache = await this.tokenCache.getToken('APP_TOKEN')
    if (tokenFromCache) {
      return tokenFromCache
    }

    const token = await this.getNewAppToken()

    if (!token) {
      return null
    }

    await this.tokenCache.storeToken('APP_TOKEN', token)

    return token.accessToken
  }

  async getCampaignsByUser(
    tiltifyId: string,
  ): Promise<TiltifyCampaignsResponse | TiltifyErrorResponse> {
    const resp = await fetch(
      `https://v5api.tiltify.com/api/public/users/${tiltifyId}/campaigns?
    updated_after=2024-10-01T00:00:00.000000Z`,
      {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
      },
    )

    if (!resp.ok) {
      return (await resp.json()) as TiltifyErrorResponse
    }

    return (await resp.json()) as TiltifyCampaignsResponse
  }

  private async getNewToken(
    refreshToken: string,
  ): Promise<TiltifyToken | null> {
    const TILTIFY_CLIENT_ID = this.env.TILTIFY_CLIENT_ID
    const TILTIFY_SECRET = this.env.TILTIFY_SECRET

    const body = {
      client_id: TILTIFY_CLIENT_ID,
      client_secret: TILTIFY_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }
    const refreshResponse = await fetch(
      'https://v5api.tiltify.com/oauth/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    )
    if (!refreshResponse.ok) {
      return null
    }
    const token: any = await refreshResponse.json()
    return {
      accessToken: token.access_token as string,
      createdAt: token.created_at as string,
      refreshToken: token.refresh_token as string,
      expiresIn: token.expires_in as number,
      scope: token.scope as string,
      tokenType: token.token_type as string,
    }
  }

  private async getNewAppToken(): Promise<TiltifyToken | null> {
    const TILTIFY_CLIENT_ID = this.env.TILTIFY_CLIENT_ID
    const TILTIFY_SECRET = this.env.TILTIFY_SECRET
    // credentials in the JSON body, never in the URL or a log (F-02)
    const body = {
      grant_type: 'client_credentials',
      client_id: TILTIFY_CLIENT_ID,
      client_secret: TILTIFY_SECRET,
      scope: 'public',
    }
    const tokenRes = await fetch('https://v5api.tiltify.com/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!tokenRes.ok) {
      console.error('tokenRes', tokenRes.status, await tokenRes.json())
      return null
    } else {
      const token: any = await tokenRes.json()
      return {
        accessToken: token.access_token as string,
        createdAt: token.created_at as string,
        refreshToken: '',
        expiresIn: token.expires_in as number,
        scope: token.scope as string,
        tokenType: token.token_type as string,
      }
    }
  }
}
