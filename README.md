# EAVE — Edge Access & Verified Egress

> **EAVE** = **E**dge **A**ccess & **V**erified **E**gress *(or **E**ave **A**ccelerates **V**erified **E**gress)*

Declarative, config-as-code Cloudflare R2 edge gateway built with the Cloudflare CLI (`cf` + `cloudflare.config.ts` + `@cloudflare/vite-plugin`).

One Worker can front multiple domains, path prefixes, and R2 buckets with four composable presets organized by **Access Mode × Data Source**:

| Preset | Access | Data Source | Edge Cache & Request Count | Best For |
| :--- | :--- | :--- | :--- | :--- |
| `public-binding` | Public | R2 Binding via `CachedR2` | Named entrypoint Workers Cache (built-in Tiered Cache, isolated per bucket/policy via `ctx.props`); **2 Worker reqs** per download (hit skips inner CPU & R2 reads) | Lightweight multi-domain / multi-prefix public buckets without extra origin domains |
| `public-cdn` | Public | Internal HTTPS Origin `fetch()` | Upstream Cloudflare CDN (enable Smart Tiered Cache on origin zone); **1 Worker req** | Public paths that need EAVE routing/CORS/prefix mapping over an existing R2 Custom Domain or HTTPS origin |
| `signed-cdn` | Stateless HMAC (`?exp&sig`) | Internal HTTPS Origin `fetch()` | Strips `?exp&sig&dl&scope` so all signed links share upstream CDN + byte-range cache; forces `Cache-Control: private, no-store`; **1 Worker req** | Expiring links, podcasts, paid/member media where many users download the same asset |
| `private-binding` | Stateless HMAC (`?exp&sig`) | R2 Binding (direct) | Bypasses shared cache; forces `Cache-Control: private, no-store`; native `Range` / `206` / `304` / `416` streaming; **1 Worker req** | Sensitive private buckets with zero public domain exposure |

> **Cacheable file size note:** Both Workers Cache and R2 Custom Domain CDN on Cloudflare Free / Pro / Business plans cap single-file cache size at **512 MB** (Enterprise defaults to 5 GB). Files larger than the plan limit stream through without being cached.

## Architecture & Traffic Routing: When to Use EAVE vs Direct R2 (0 Worker)

EAVE is for requests that need **per-request decisions** (HMAC verification, path-level access control, dynamic bucket/prefix selection, or unified CORS). For **pure public, high-volume downloads** where every user gets the exact same object, bypass the Worker so downloads do not burn Workers request quotas:

| Scenario | Recommended Path | Worker Reqs | Notes |
| :--- | :--- | :---: | :--- |
| **Hot public downloads (standard DNS)** | Custom domain bound directly to R2 (no Worker route) | **0** | Native CDN; enable Smart Tiered Cache on the zone |
| **Hot public downloads + SaaS preferred route (优选)** | Preferred CNAME → SaaS zone → **Cloud Connector** → same-zone R2 custom domain | **0** | Keeps preferred CNAME ingress with zero Worker invocations (see [`docs/origin-setup.md`](./docs/origin-setup.md)) |
| **Same domain mixing public & protected paths** | Set `routePatterns` on the EAVE route (e.g. `["media.example.com/episodes/*"]`) so public paths bypass the Worker | **0** (public) / **1** (protected) | Without `routePatterns`, `${host}/*` invokes the Worker for every path |
| **Signed / expiring downloads + shared edge cache** | EAVE `signed-cdn` → WAF secret → internal R2 custom domain | **1** | Best balance of auth, shared CDN hit rate, and request cost |
| **Strict private files (no public origin)** | EAVE `private-binding` → direct R2 Binding | **1** | Bucket never gets a public custom domain |
| **Multi-bucket public files without extra domains** | EAVE `public-binding` → `CachedR2` (Workers Cache) | **2** | Zero origin-domain/WAF setup; built-in Tiered Cache & multi-domain isolation via `ctx.props` |

## Cache-Control Policy

Public responses (`public-binding` / `public-cdn`) follow one predictable precedence rule on `2xx` responses:

1. Route-level `overrideCacheControl` (if set)
2. Existing `Cache-Control` from R2 object metadata or upstream origin (e.g. `no-store` on `latest.json`)
3. Fallback: `rule.defaultCacheControl ?? "public, max-age=300"` (5 minutes, **never auto-`immutable`**)

- `4xx` / `5xx` responses never receive fallback public cache headers (and binding `412` / `416` errors strip object metadata with `Cache-Control: no-store`, preventing accidental long-term caching of errors).
- `304 Not Modified` preserves existing metadata / upstream headers instead of fabricating a fresh default TTL.
- Only opt into `public, max-age=31536000, immutable` explicitly via object metadata or a versioned path override (`defaultCacheControl`) when URLs are guaranteed never to be overwritten.

## Quick Configuration

Maintain `routes.config.ts` — `cloudflare.config.ts` derives R2 bindings and Worker route triggers automatically from `BUCKETS` and `ROUTES`:

```ts
export const BUCKETS = {
	RELEASES: "my-releases",
} as const;

export const ROUTES = {
	"dl.example.com": {
		preset: "public-binding",
		bucket: "RELEASES",
		routeZone: "saas.example",
		// Optional: narrow Worker triggers so other paths on the same host bypass EAVE
		// routePatterns: ["dl.example.com/private/*"],
	},
} satisfies Record<string, RouteConfig<BucketBindingKey>>;
```

GitHub Actions automatically validates `routes.config.ts`, runs typechecks, unit tests, and `cf build` on push and pull requests; deployment (`cf deploy`) is triggered manually via `workflow_dispatch` on `main`.

## Local Development

Requires **Node.js 24+** (`npm ci` installs dependencies):

```bash
npm ci
npm run check:config   # Validate BUCKETS / ROUTES consistency
npm run typecheck      # Generate cf Worker types & run tsc
npm test               # Run unit tests (node --test)
npm run build          # Build bundle with cf build
npm run deploy         # Deploy Worker & triggers with cf deploy
```

## Signed URL SDK

Services issuing timed links can import `signUrl` from [`sdk/sign-url.ts`](./sdk/sign-url.ts) (zero dependencies, pure Web Crypto):

```ts
import { signUrl } from "./sdk/sign-url.ts";

const url = await signUrl({
	host: "podcast.example.com",
	path: "/episodes/ep01.mp3",
	secret: process.env.PODCAST_SIGN_KEY!,
	ttlSeconds: 3600,
	downloadName: "节目 01.mp3", // UTF-8 filenames are encoded via RFC 5987
});
```

Both `paths` overrides and `scopePrefix` enforce path-segment boundaries (e.g. `/covers` matches `/covers` and `/covers/...`, never `/covers-private/...`).

## CI/CD Secrets

`.github/workflows/deploy.yml` requires two GitHub Actions secrets:

- `CLOUDFLARE_API_TOKEN` — Account API token with Workers Scripts Write/Read, Workers R2 Storage Read, Workers Routes Write, and Zone Read
- `CLOUDFLARE_ACCOUNT_ID` — Target Cloudflare Account ID

## Origin, Preferred-Route & Cloud Connector Setup

See [`docs/origin-setup.md`](./docs/origin-setup.md) for:
- Zero-Worker preferred-route public R2 downloads via **Cloudflare for SaaS + Cloud Connector**
- Splitting public (0-Worker) and protected (EAVE) paths on the same domain with `routePatterns`
- Internal R2 Custom Domain + single WAF rule lockdown for `signed-cdn`
- Tiered Cache differences between Workers Cache and R2 Custom Domain CDN
