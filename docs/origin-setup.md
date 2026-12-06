# Origin, SaaS Routing, Cloud Connector & Secrets Guide

`eave` works as a standalone Worker on any Cloudflare zone. If you route custom domains through **Cloudflare for SaaS** (e.g., for CNAME optimization / 优选), want **zero-Worker direct R2 downloads** for hot public assets, or use the `public-cdn` / `signed-cdn` presets, follow this guide.

---

## 1. Zero-Worker Public R2 via SaaS + Cloud Connector (Preferred Route)

If a bucket or path is **100% public** and receives heavy download traffic (e.g., app installers, public images), routing it through EAVE consumes Workers requests on every download (1 req for `public-cdn`, 2 reqs for `public-binding` → `CachedR2`).

Because R2 Custom Domains create managed read-only proxied DNS records, you cannot directly point an R2 Custom Domain to a gray-cloud preferred CNAME. Instead, you can combine **Cloudflare for SaaS** with **Cloud Connector** (available on all plans, including Free):

```text
Client
  → dl.example.com (DNS-only CNAME to preferred IP/CNAME)
  → SaaS Zone (saas.example, Custom Hostname: dl.example.com)
  → Cloud Connector Rule (matches host or public path)
  → r2-public.saas.example (R2 Custom Domain in the SAME zone)
  → Native Cloudflare CDN (+ Smart Tiered Cache) → R2 Bucket
```

### Requirements & Steps
1. **Bind an R2 Custom Domain inside the SaaS zone** (e.g. `r2-public.saas.example` on `saas.example`). Cloud Connector requires the R2 Custom Domain to live in the **same zone** as the Cloud Connector rule (`r2.dev` is not supported).
2. **Create a Cloud Connector rule** in `saas.example` (`Rules → Cloud Connector`):
   - Provider: **Cloudflare R2**
   - Bucket / Host: `r2-public.saas.example`
   - Traffic filter: e.g. `http.host eq "dl.example.com"` (or narrow by path, such as `http.host eq "media.example.com" and starts_with(http.request.uri.path, "/public/")`).
3. **Ensure no EAVE Worker Route captures those public paths**:
   - For a dedicated public domain (`dl.example.com`), omit it from `ROUTES` in `routes.config.ts`.
   - For a **mixed domain** where `/public/*` should hit Cloud Connector (0 Worker) and `/episodes/*` should go through EAVE (`signed-cdn` / `private-binding`), set `routePatterns` in `routes.config.ts`:
     ```ts
     "media.example.com": {
       preset: "signed-cdn",
       origin: "https://r2-media.saas.example",
       secret: "MEDIA_SIGN_KEY",
       routeZone: "saas.example",
       routePatterns: ["media.example.com/episodes/*"],
     }
     ```
     Only `/episodes/*` triggers the Worker; `/public/*` never invokes EAVE.
4. **Enable Smart Tiered Cache** on `saas.example` (`Caching → Tiered Cache`) so edge PoPs share upper-tier cache hits instead of each PoP reading from R2 independently.
5. **Verify with a test Custom Hostname** before migrating production traffic:
   - TLS certificate matches `dl.example.com`;
   - Response returns the expected object and `CF-Cache-Status: HIT` on repeat requests;
   - EAVE Worker invocation metrics do **not** increment.

---

## 2. Cloudflare for SaaS Routing into EAVE (`public-binding` / `private-binding`)

When traffic **should** pass through EAVE (e.g., `private-binding` with zero public origin, or lightweight multi-domain `public-binding` via `CachedR2`):

1. Add the domain to `ROUTES` in `routes.config.ts` with `routeZone: "saas.example"` (and optional `routePatterns`) and deploy (`npm run deploy`).
2. In `saas.example`, create a **Custom Hostname** for `dl.example.com` (DCV via TXT for zero-downtime migration) pointing to your SaaS fallback origin.
3. Wait for `status` and `ssl.status` to become `active`, verify via `curl --resolve dl.example.com:443:<OPTIMIZED_IP> https://dl.example.com/...`, then switch `dl.example.com` DNS to a **DNS-only (gray cloud)** CNAME pointing to your preferred CNAME target.
4. *(Optional)* Remove any old direct R2 Custom Domain from the bucket once live traffic is verified.

### Caching & Billing Behavior of `public-binding` (`CachedR2`)
- The default export is **uncached** and handles hostname routing, path normalization, CORS, and HMAC checks.
- Only `public-binding` routes call the named `CachedR2` entrypoint (`ctx.exports.CachedR2({ props })`), where **Workers Cache** is enabled.
- Workers Cache keys include `ctx.props` (`bucket`, `defaultCacheControl`, `overrideCacheControl`), so multiple domains and prefixes never share stale or cross-bucket entries.
- **Tiered Cache is built-in** to Workers Cache (no zone-level Smart Tiered Cache toggle needed).
- **Request accounting:** Cloudflare counts both the outer gateway request and the cached `ctx.exports.CachedR2` invocation (2 Worker requests per download; cache hits eliminate inner CPU time and R2 Class B reads).

---

## 3. Internal Origin Setup (`public-cdn` / `signed-cdn`)

The `public-cdn` and `signed-cdn` presets proxy requests (1 Worker request) to an internal HTTPS origin—typically an R2 Custom Domain on your auxiliary zone (e.g. `https://r2-podcast.saas.example`).

### Step A: Bind an Internal R2 Custom Domain & Enable Tiered Cache
1. Attach a dedicated subdomain (e.g. `r2-podcast.saas.example`) to the R2 bucket. Do **not** add this internal origin hostname to `ROUTES` in `routes.config.ts` (`npm run check:config` guards against proxy loops).
2. Enable **Smart Tiered Cache** on `saas.example` so global PoPs reuse upper-tier cache entries for signed downloads. *(Remember: Free / Pro / Business plans cap cached object size at 512 MB per file.)*

### Step B: Lock Down the Internal Origin with One WAF Rule
For `signed-cdn` routes, prevent direct access to `r2-*.saas.example` from bypassing signature checks:

1. Generate a high-entropy random secret and store it on the Worker via `cf` **before** sending traffic to `signed-cdn` (missing origin secrets fail closed with `500`):
   ```bash
   npx cf workers secrets put GATEWAY_ORIGIN_SECRET
   ```
   *(If a route specifies a custom `originSecretEnv`, put that secret name instead.)*
2. In the auxiliary zone (`saas.example`), create **one** WAF Custom Rule shared by all internal R2 origin hostnames:
   - **Condition**:
     ```text
     (http.host wildcard "r2-*.saas.example" and http.request.headers["x-r2-gateway-secret"][0] ne "<YOUR_SECRET>")
     ```
   - **Action**: `Block` (`403`)

Because Cloudflare WAF evaluates **before** edge cache and R2 origin serving, external requests without `X-R2-Gateway-Secret` are blocked immediately, while authenticated requests from `eave` (with `?exp&sig&dl&scope` stripped) hit the native CDN cache and byte-range cache cleanly. Upstream `3xx` redirects (other than `304`) are never followed and return `502 Bad Gateway` so neither the secret header nor the internal origin hostname can leak.

---

## 4. Managing Signing Secrets

For `signed-cdn` and `private-binding` routes, provision the Worker secret matching the `secret` field in `routes.config.ts`:

```bash
npx cf workers secrets put PODCAST_SIGN_KEY
```

Use the exact same secret on your application backend when calling `signUrl()` from [`sdk/sign-url.ts`](../sdk/sign-url.ts).
