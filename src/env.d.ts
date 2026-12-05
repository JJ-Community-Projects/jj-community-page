/// <reference path="../.astro/types.d.ts" />
// type D1Database = import("@cloudflare/workers-types").D1Database;
// type DurableObjectNamespace = import("@cloudflare/workers-types").DurableObjectNamespace;
/// <reference path="../.astro/types.d.ts" />
type Runtime = import('@astrojs/cloudflare').Runtime;

// Donation reader webhooks: set per environment (secret + var). Typed as `string` so a later
// `wrangler types` (which emits them as required once they are in vars / .dev.vars) still merges,
// but they may be unset at runtime: the code checks both before use.
declare namespace Cloudflare {
  interface Env {
    /** Signing key of this environment's Tiltify webhook endpoint (`wrangler secret put`). */
    TILTIFY_WEBHOOK_SECRET: string;
    /** Id of this environment's Tiltify webhook endpoint (subscriptions are created under it). */
    TILTIFY_WEBHOOK_ENDPOINT_ID: string;
  }
}

declare namespace App {
  interface Locals extends Runtime {
    user: import("/lib/auth/User").User | null;
    session: import("/lib/auth/Session").Session | null;
  }
}
