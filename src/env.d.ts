/// <reference path="../.astro/types.d.ts" />
// type D1Database = import("@cloudflare/workers-types").D1Database;
// type DurableObjectNamespace = import("@cloudflare/workers-types").DurableObjectNamespace;
/// <reference path="../.astro/types.d.ts" />
type Runtime = import('@astrojs/cloudflare').Runtime;

// Per-environment webhook config. Typed `string` so later `wrangler types` output still merges,
// but may be unset at runtime: callers check before use.
declare namespace Cloudflare {
  interface Env {
    /** Signing key of this environment's Tiltify webhook endpoint (`wrangler secret put`). */
    TILTIFY_WEBHOOK_SECRET: string;
    /** Tiltify webhook endpoint id; subscriptions are created under it. */
    TILTIFY_WEBHOOK_ENDPOINT_ID: string;
  }
}

declare namespace App {
  interface Locals extends Runtime {
    user: import("/lib/auth/User").User | null;
    session: import("/lib/auth/Session").Session | null;
  }
}
