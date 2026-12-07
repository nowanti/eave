# EAVE — Edge Access & Verified Egress

Declarative, config-as-code Cloudflare R2 edge gateway template built with the Cloudflare CLI (`cf` + `cloudflare.config.ts` + `@cloudflare/vite-plugin`).

> **Docs**: <https://eave.nnz.one/> · **中文文档**: <https://eave.nnz.one/zh/> · **AI Agents**: [`llms.txt`](https://eave.nnz.one/llms.txt) · [`skill.md`](https://eave.nnz.one/skill.md)

One Worker can front multiple domains, path prefixes, and R2 buckets using four composable presets organized by **Access Mode × Data Source**:

| Preset | Access | Data Source | Edge Cache & Worker Reqs | Best For |
| :--- | :--- | :--- | :--- | :--- |
| `public-binding` | Public | R2 Binding (`CachedR2`) | Workers Cache with Tiered Cache (isolated per bucket/policy); **2 reqs** (cache hit skips R2 reads) | Multi-domain / multi-prefix public buckets without extra origin domains |
| `public-cdn` | Public | Internal HTTPS Origin | Upstream Cloudflare CDN (enable Smart Tiered Cache on origin zone); **1 req** | Routing, CORS, or prefix mapping over an existing R2 Custom Domain or HTTPS origin |
| `signed-cdn` | Stateless HMAC (`?exp&sig`) | Internal HTTPS Origin | Strips auth query params so all signed links share CDN + byte-range cache; defaults to `private, no-store`; **1 req** | Expiring links, podcasts, paid/member media with high shared-cache hit rate |
| `private-binding` | Stateless HMAC (`?exp&sig`) | R2 Binding (direct) | Bypasses shared cache; defaults to `private, no-store`; native `Range` / `206` / `304` / `416` streaming; **1 req** | Strictly private buckets with zero public domain exposure |

- **512 MB cache cap**: Cloudflare Free / Pro / Business plans cap single-file cache size at **512 MB** (Enterprise defaults to 5 GB); larger files stream through uncached.
- **Preferred IP / Cloudflare for SaaS**: Ingress (standard proxied DNS vs gray-cloud preferred IP/CNAME) is orthogonal to presets — all four presets and zero-Worker Cloud Connector work behind preferred IPs ([Preferred IP Guide](https://eave.nnz.one/docs/guides/preferred-ip-saas/)).
- **Predictable `Cache-Control`**: Public presets preserve R2/origin `Cache-Control` by default, fall back to `public, max-age=300` on `2xx` (never auto-`immutable`), and never cache `4xx`/`5xx`. Signed presets default to `private, no-store` (configurable via `signedCacheControl`). See [Configuration Reference](https://eave.nnz.one/docs/configuration/).

## Quick Start (Cloud-Only via GitHub Template + Workers Builds)

EAVE is a self-hosted **GitHub template repository** — all of your custom configuration lives in [`routes.config.ts`](./routes.config.ts), so upstream upgrades never overwrite your routes.

1. Click **Use this template** on GitHub to create a **Private** repository.
2. Edit [`routes.config.ts`](./routes.config.ts) directly in the GitHub web editor and commit to `main` (`cloudflare.config.ts` derives R2 bindings and Worker route triggers automatically):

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

3. Connect the repository in **Cloudflare Dashboard → Workers & Pages → Create → Continue with Git**:
   - **Build command**: `npm run check:config && npm run build`
   - **Deploy command**: `npm run deploy`
   - *(Tip)* To auto-sync Worker Routes from `routeZone`, configure the Workers Builds API token with **Workers Scripts (Edit)**, **Workers R2 Storage (Read)**, **Workers Routes (Edit)**, and **Zone (Read)** — or add the route once manually ([Quickstart details](https://eave.nnz.one/docs/quickstart/#cloud-setup)).
4. Add a **proxied (orange-cloud)** placeholder DNS record for `dl.example.com` (for example, `AAAA` `dl` → `100::`) so Cloudflare routes traffic into the Worker (or follow the [Preferred IP Guide](https://eave.nnz.one/docs/guides/preferred-ip-saas/) for SaaS ingress).
5. Upload a test file to your R2 bucket and open `https://dl.example.com/<file>`.

Every future push to `main` automatically validates, builds, and deploys via Workers Builds. GitHub Actions (`.github/workflows/ci.yml`) also runs `check:config`, `typecheck`, `test`, and `build` on every push/PR with zero secrets required.

## When to Use EAVE vs Direct R2 (0 Worker)

Use EAVE when requests need **per-request decisions** (HMAC auth, path-level rules, dynamic bucket/prefix mapping, or unified CORS). For **pure public, high-volume downloads** where every user fetches the same object, bypass the Worker to save Workers request quotas:

| Scenario | Recommended Path | Worker Reqs | Notes |
| :--- | :--- | :---: | :--- |
| **Hot public downloads (standard DNS)** | Custom domain bound directly to R2 | **0** | Native CDN; enable Smart Tiered Cache on the zone |
| **Hot public downloads + SaaS preferred IP** | Preferred CNAME → SaaS zone → **Cloud Connector** → R2 custom domain | **0** | Keeps preferred CNAME ingress with zero Worker invocations ([Zero-Worker SaaS Guide](https://eave.nnz.one/docs/guides/zero-worker-saas/)) |
| **Same domain mixing public & protected paths** | Set `routePatterns` (e.g. `["media.example.com/episodes/*"]`) | **0** / **1** | Public paths bypass the Worker; without `routePatterns`, `${host}/*` invokes it on all paths |
| **Signed / expiring downloads + shared edge cache** | `signed-cdn` → WAF secret → internal R2 custom domain | **1** | Best balance of auth, shared CDN hit rate, and request cost |
| **Strict private files (no public origin)** | `private-binding` → direct R2 Binding | **1** | Bucket never gets a public custom domain |
| **Multi-bucket public files without extra domains** | `public-binding` → `CachedR2` (Workers Cache) | **2** | Zero origin-domain or WAF setup |

## Signed URL SDK

[`sdk/sign-url.ts`](./sdk/sign-url.ts) is a self-contained ~110-line, zero-dependency Web Crypto module designed to be **vendored directly into consumer projects** — no npm package required (works natively in Cloudflare Workers, Node.js 18+/24+, Bun, and Deno):

```bash
curl -fsSL https://github.com/nowanti/eave/releases/latest/download/sign-url.ts -o src/lib/eave-sign.ts
```

*(You can also copy `sdk/sign-url.ts` directly from your EAVE template repository, or replace `latest/download` with `download/v0.1.0` to pin a specific release.)*

```ts
import { signUrl } from "./lib/eave-sign.ts";

const url = await signUrl({
	host: "podcast.example.com",
	path: "/episodes/ep01.mp3",
	secret: process.env.PODCAST_SIGN_KEY!,
	ttlSeconds: 3600,
	downloadName: "episode-01.mp3", // UTF-8 filenames are encoded via RFC 5987
});
```

Configure the matching secret (`PODCAST_SIGN_KEY`) on the Worker under **Settings → Variables and Secrets** (or `npx cf workers secrets put PODCAST_SIGN_KEY`); missing secrets fail closed with `500`. Both `paths` overrides and `scopePrefix` enforce path-segment boundaries (e.g. `/covers` never matches `/covers-private/...`). See the [Signed URL SDK docs](https://eave.nnz.one/docs/sdk/).

## Local Development & Upstream Sync

Requires **Node.js 24+**:

```bash
git clone https://github.com/nowanti/eave.git
cd eave
npm ci
npx cf auth login      # Authenticate with Cloudflare
npm run dev            # Run locally with Miniflare / local R2
npm run check:config   # Validate BUCKETS / ROUTES consistency
npm run typecheck      # Generate cf Worker types & run tsc
npm test               # Run unit tests (node --test)
npm run build          # Build bundle with cf build
npm run deploy         # Deploy Worker & route triggers
```

**One-click cloud upgrades**: Private template repos include `.github/workflows/sync-upstream.yml` — run **Actions → Sync Upstream EAVE → Run workflow** (accepts a pinned release tag such as `v0.1.0` or `main`) to pull the latest core files from `nowanti/eave` without touching `routes.config.ts`, verify against your config, and open a PR on `chore/sync-upstream`. Use **Watch → Custom → Releases** on GitHub to get notified of core gateway updates.

## Documentation & Guides

Full bilingual (EN / ZH) documentation is hosted at <https://eave.nnz.one/>:

- [Overview & Presets](https://eave.nnz.one/docs/overview/) · [Quickstart](https://eave.nnz.one/docs/quickstart/) · [Configuration Reference](https://eave.nnz.one/docs/configuration/) · [Security & Operations](https://eave.nnz.one/docs/operations/)
- [Preferred IP Guide (Cloudflare for SaaS)](https://eave.nnz.one/docs/guides/preferred-ip-saas/)
- [Zero-Worker Public R2 via SaaS + Cloud Connector](https://eave.nnz.one/docs/guides/zero-worker-saas/)
- [Internal R2 Origin & WAF Lockdown](https://eave.nnz.one/docs/guides/internal-origin-waf/)
- [R2 Binding, SaaS Ingress & CachedR2](https://eave.nnz.one/docs/guides/binding-and-cache/)

<details>
<summary>Contributing to the documentation site (maintainers)</summary>

The documentation site in [`docs/`](./docs/) is a standalone [OINK](https://oink.pgsty.com) (Hugo) subproject (requires Hugo installed locally):

```bash
npm run docs:dev       # Preview locally at http://localhost:1313/
npm run docs:build     # Production build to docs/public/ (with llms.txt & navigation.json)
npm run docs:deploy    # Deploy docs/public/ to Cloudflare Workers via docs/cloudflare.config.ts
```

</details>

## License

[MIT](./LICENSE)
