# EAVE — Edge Access & Verified Egress

> **EAVE** = **E**dge **A**ccess & **V**erified **E**gress *(or **E**ave **A**ccelerates **V**erified **E**gress)*
>
> **Docs**: <https://eave.nnz.one/> · **中文文档**: <https://eave.nnz.one/zh/> · **AI Agents**: [`llms.txt`](https://eave.nnz.one/llms.txt) / [`skill.md`](https://eave.nnz.one/skill.md)

Declarative, config-as-code Cloudflare R2 edge gateway built with the Cloudflare CLI (`cf` + `cloudflare.config.ts` + `@cloudflare/vite-plugin`).

One Worker can front multiple domains, path prefixes, and R2 buckets with four composable presets organized by **Access Mode × Data Source**:

| Preset | Access | Data Source | Edge Cache & Request Count | Best For |
| :--- | :--- | :--- | :--- | :--- |
| `public-binding` | Public | R2 Binding via `CachedR2` | Named entrypoint Workers Cache (built-in Tiered Cache, isolated per bucket/policy via `ctx.props`); **2 Worker reqs** per download (hit skips inner CPU & R2 reads) | Lightweight multi-domain / multi-prefix public buckets without extra origin domains |
| `public-cdn` | Public | Internal HTTPS Origin `fetch()` | Upstream Cloudflare CDN (enable Smart Tiered Cache on origin zone); **1 Worker req** | Public paths that need EAVE routing/CORS/prefix mapping over an existing R2 Custom Domain or HTTPS origin |
| `signed-cdn` | Stateless HMAC (`?exp&sig`) | Internal HTTPS Origin `fetch()` | Strips `?exp&sig&dl&scope` so all signed links share upstream CDN + byte-range cache; forces `Cache-Control: private, no-store`; **1 Worker req** | Expiring links, podcasts, paid/member media where many users download the same asset |
| `private-binding` | Stateless HMAC (`?exp&sig`) | R2 Binding (direct) | Bypasses shared cache; forces `Cache-Control: private, no-store`; native `Range` / `206` / `304` / `416` streaming; **1 Worker req** | Sensitive private buckets with zero public domain exposure |

> **Cacheable file size note:** Both Workers Cache and R2 Custom Domain CDN on Cloudflare Free / Pro / Business plans cap single-file cache size at **512 MB** (Enterprise defaults to 5 GB). Files larger than the plan limit stream through without being cached.
>
> **Preferred IP / Cloudflare for SaaS note:** Ingress (standard proxied DNS vs gray-cloud preferred IP/CNAME via Cloudflare for SaaS) is orthogonal to backend presets — **all four EAVE presets** and zero-Worker Cloud Connector work behind preferred IPs. See the [Preferred IP Guide](./docs/content/docs/guides/preferred-ip-saas.md).

## Architecture & Traffic Routing: When to Use EAVE vs Direct R2 (0 Worker)

EAVE is for requests that need **per-request decisions** (HMAC verification, path-level access control, dynamic bucket/prefix selection, or unified CORS). For **pure public, high-volume downloads** where every user gets the exact same object, bypass the Worker so downloads do not burn Workers request quotas:

| Scenario | Recommended Path | Worker Reqs | Notes |
| :--- | :--- | :---: | :--- |
| **Hot public downloads (standard DNS)** | Custom domain bound directly to R2 (no Worker route) | **0** | Native CDN; enable Smart Tiered Cache on the zone |
| **Hot public downloads + SaaS preferred route (优选)** | Preferred CNAME → SaaS zone → **Cloud Connector** → same-zone R2 custom domain | **0** | Keeps preferred CNAME ingress with zero Worker invocations (see [Zero-Worker SaaS Guide](./docs/content/docs/guides/zero-worker-saas.md)) |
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

## Quick Start (Cloud-Only via GitHub Template + Workers Builds)

1. Click **Use this template** on GitHub to create a private repository.
2. Edit `routes.config.ts` directly in the GitHub web editor (`BUCKETS` and `ROUTES`) and commit to `main` — `cloudflare.config.ts` derives R2 bindings and Worker route triggers automatically:

```ts
export const BUCKETS = {
	RELEASES: "my-releases",
} as const;

export const ROUTES = {
	"dl.example.com": {
		preset: "public-binding",
		bucket: "RELEASES",
		routeZone: "example.com", // Use your SaaS zone when pairing with preferred IPs
		// Optional: narrow Worker triggers so other paths on the same host bypass EAVE
		// routePatterns: ["dl.example.com/private/*"],
	},
} satisfies Record<string, RouteConfig<BucketBindingKey>>;
```

3. Connect the repository in **Cloudflare Dashboard → Workers & Pages → Create → Continue with Git** with:
   - **Build command**: `npm run check:config && npm run build`
   - **Deploy command**: `npm run deploy`

Every future push to `main` automatically validates, builds, and deploys updates. GitHub Actions (`.github/workflows/ci.yml`) also runs `check:config`, `typecheck`, `test`, and `build` on every push/PR with zero secrets required.

## Local Development

Requires **Node.js 24+** (`npm ci` installs dependencies):

```bash
git clone https://github.com/nowanti/eave.git
cd eave
npm ci
npx cf auth login      # Authenticate with your Cloudflare account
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

## GitHub Actions CI & Cloud Upstream Sync

- `.github/workflows/ci.yml` runs `check:config`, `typecheck`, `test`, and `build` on every push and pull request with **no secrets required**. Actual Worker deployments are handled by Cloudflare Workers Builds (or local `npm run deploy`).
- `.github/workflows/sync-upstream.yml` lets private template repos upgrade in one click (**Actions → Sync Upstream EAVE → Run workflow**): it pulls the latest core files from `nowanti/eave` without touching `routes.config.ts`, verifies your config, and prepares a PR on `chore/sync-upstream`.

## Documentation Site (OINK + Cloudflare Workers)

The bilingual (EN / ZH) human-and-AI documentation site lives in [`docs/`](./docs/) as a self-contained [OINK](https://oink.pgsty.com) (Hugo) subproject deployed to Cloudflare Workers Static Assets via `cf`:

```bash
npm run docs:dev       # Preview locally at http://localhost:1313/
npm run docs:build     # Production build to docs/public/ (with llms.txt, llms-full.txt, navigation.json)
npm run docs:deploy    # Deploy docs/public/ to Cloudflare Workers via docs/cloudflare.config.ts
```

Guides in the docs site:
- [Preferred IP Guide (Cloudflare for SaaS)](./docs/content/docs/guides/preferred-ip-saas.md)
- [Zero-Worker Public R2 via SaaS + Cloud Connector](./docs/content/docs/guides/zero-worker-saas.md)
- [Internal R2 Origin & WAF Lockdown](./docs/content/docs/guides/internal-origin-waf.md)
- [R2 Binding, SaaS Ingress & CachedR2](./docs/content/docs/guides/binding-and-cache.md)
