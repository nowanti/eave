---
title: Configuration Reference
linkTitle: Configuration
description: Complete reference for BUCKETS, ROUTES, RouteConfig, RouteRule, CorsConfig, path-prefix matching, Cache-Control precedence, and automatic cloudflare.config.ts derivation.
weight: 30
---

`routes.config.ts` is the single source of truth for EAVE. You edit `BUCKETS` and `ROUTES`; `cloudflare.config.ts` derives all Cloudflare R2 bindings and `triggers.fetch` Worker routes automatically.

## `BUCKETS` Map {#buckets}

Declare every R2 bucket accessed by `public-binding` or `private-binding` routes:

```ts {title="routes.config.ts"}
export const BUCKETS = {
  RELEASES: "my-releases",
  ASSETS: "my-assets",
  PRIVATE_FILES: "private-files",
} as const;

export type BucketBindingKey = keyof typeof BUCKETS;
```

- **Key** (`RELEASES`): Worker `env` binding name referenced by `route.bucket`.
- **Value** (`"my-releases"`): Exact Cloudflare R2 bucket name in your account.

## `RouteConfig` Fields {#route-config}

Each entry in `ROUTES` maps a lowercase-matched hostname (for example `"dl.example.com"`) to a `RouteConfig<BucketBindingKey>`:

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `preset` | `"public-binding" \| "public-cdn" \| "signed-cdn" \| "private-binding"` | yes | | Gateway preset combining access control and data source backend. |
| `bucket` | `BucketBindingKey` | | | R2 binding key declared in `BUCKETS`. Required for `public-binding` and `private-binding`. |
| `origin` | `string` | | | Internal `https://` origin URL (typically an internal R2 Custom Domain). Required for `public-cdn` and `signed-cdn`. Must not match any hostname in `ROUTES`. |
| `secret` | `string` | | | Worker secret env var name storing the HMAC signing key. Required for `signed-cdn` and `private-binding`. |
| `originSecretEnv` | `string` | | `"GATEWAY_ORIGIN_SECRET"` | Worker secret env var name injected to authenticate against WAF-locked CDN origins. |
| `originSecretHeader` | `string` | | `"X-R2-Gateway-Secret"` | Request header name sent to `origin` carrying the origin secret. |
| `keyPrefix` | `string` | | | Optional path prefix prepended to the R2 object key or upstream path (normalized cleanly). |
| `defaultCacheControl` | `string` | | `"public, max-age=300"` | Fallback `Cache-Control` on `2xx` public responses when R2 metadata or upstream origin has none. |
| `overrideCacheControl` | `string` | | | Explicit `Cache-Control` override for `public-binding` / `public-cdn` (`2xx` and `304`), taking precedence over R2 metadata and upstream headers. |
| `signedCacheControl` | `"private, no-store" \| "private-remaining"` | | `"private, no-store"` | Client `Cache-Control` for signed/private `2xx` and `304` responses. `"private-remaining"` emits `private, max-age=<remainingSeconds>`. |
| `cors` | `CorsConfig` | | | Optional CORS response headers and `OPTIONS` preflight handling. |
| `routeZone` | `string` | | | Cloudflare Zone name used by `cloudflare.config.ts` to register `triggers.fetch` Worker routes automatically. |
| `routePatterns` | `string[]` | | `[${host}/*]` | Narrow Worker route trigger patterns on `routeZone` (requires `routeZone`). Paths outside these patterns bypass EAVE completely. |
| `paths` | `Record<string, Partial<RouteRule>>` | | | Per-path-prefix overrides merged onto the host rule using longest segment-boundary prefix match. |
{.fields caption="RouteConfig & RouteRule" meta="type required default"}

## `CorsConfig` Fields {#cors-config}

When `cors` is configured on a route or path rule, EAVE applies CORS headers centrally at the router exit (including error responses) and responds `204 No Content` to `OPTIONS` preflight requests.

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `allowOrigin` | `string` | yes | | Value for `Access-Control-Allow-Origin` (e.g. `"*"` or `"https://app.example.com"`). |
| `allowMethods` | `string[]` | | `["GET", "HEAD", "OPTIONS"]` | Value joined for `Access-Control-Allow-Methods`. |
| `maxAge` | `number` | | | Optional `Access-Control-Max-Age` in seconds. |
{.fields caption="CorsConfig" meta="type required default"}

EAVE automatically exposes `Accept-Ranges, Content-Range, ETag, Content-Disposition` via `Access-Control-Expose-Headers`, and allows `Range, If-Range, If-None-Match, If-Modified-Since, If-Match, If-Unmodified-Since` on `OPTIONS` preflight responses.

## Path Prefix Matching (`paths`) {#path-matching}

`paths` keys must start with `/` and are matched against the normalized request path using **longest prefix wins** with strict **segment-boundary enforcement**:

- `/covers/` matches `/covers/ep01.jpg`, never `/covers-private/ep01.jpg`.
- `/latest.json` (no trailing slash) matches `/latest.json` and `/latest.json/...`, never `/latest.json.bak`.
- Matched override fields are shallow-merged onto the parent host rule (`{ ...route, ...override }`), so a `signed-cdn` host can selectively make `/covers/` public with `{ preset: "public-cdn" }` while keeping `origin` inherited.

```ts {title="Mixed public and signed paths on one host"}
"podcast.example.com": {
  preset: "signed-cdn",
  origin: "https://r2-podcast.saas.example",
  secret: "PODCAST_SIGN_KEY",
  routeZone: "saas.example",
  paths: {
    "/covers/": { preset: "public-cdn" },
    "/feed.xml": {
      preset: "public-cdn",
      overrideCacheControl: "public, max-age=60",
    },
  },
},
```

## Cache-Control Policy {#cache-control}

### Public Presets (`public-binding` / `public-cdn`) {#cache-public}

On `2xx` responses, EAVE applies one predictable precedence order:

1. `rule.overrideCacheControl` (if explicitly configured)
2. Existing `Cache-Control` from R2 object HTTP metadata or upstream origin (for example `no-store` on `latest.json`)
3. Fallback: `rule.defaultCacheControl ?? "public, max-age=300"` (5 minutes — **never auto-`immutable`**)

- `4xx` / `5xx` responses never receive fallback public cache headers; binding `412` and `416` errors strip object metadata and emit `Cache-Control: no-store`.
- `304 Not Modified` preserves existing metadata or upstream headers (applying `overrideCacheControl` only if set) instead of fabricating a fresh default TTL.
- Opt into `public, max-age=31536000, immutable` only via R2 object metadata or a versioned path override when URLs are guaranteed never to be overwritten.

### Signed & Private Presets (`signed-cdn` / `private-binding`) {#cache-signed}

- Defaults to `Cache-Control: private, no-store` on all responses so downstream proxies and browsers do not store protected content beyond the active session.
- Set `signedCacheControl: "private-remaining"` to allow the client browser to cache `2xx` / `304` responses privately until the signature expires (`private, max-age=<remainingSeconds>`).
- Failed authentication responses (`403`) always emit `Cache-Control: private, no-store`.

## Automatic `cloudflare.config.ts` Derivation & Validation {#validation}

`cloudflare.config.ts` keeps the default Worker export uncached (so host routing, CORS, and HMAC checks run cleanly) and enables Workers Cache exclusively on the named `CachedR2` entrypoint:

```ts {title="cloudflare.config.ts (excerpt)"}
exports: {
  CachedR2: exports.worker({
    cache: { enabled: true },
  }),
},
triggers: routeTriggers, // derived from ROUTES[*].routeZone + routePatterns
env: r2Bindings,         // derived from BUCKETS
```

Run `npm run check:config` (`scripts/validate-config.ts`) before every build to verify:

- Every `*-binding` route or `paths` override references a key declared in `BUCKETS`.
- Every `*-cdn` route or `paths` override has a valid `https://` `origin` whose hostname does not collide with any key in `ROUTES` (preventing proxy loops).
- Every `signed-cdn` and `private-binding` rule specifies a non-empty `secret` env var name.
- Every `routePatterns` entry has a paired `routeZone` and valid pattern format, and every `paths` key starts with `/`.
