---
name: eave-gateway
description: "Configure, validate, secure, and integrate EAVE (Edge Access & Verified Egress), a declarative Cloudflare R2 edge gateway built with the Cloudflare CLI (cf). Use when adding R2 buckets or routes to routes.config.ts, choosing between presets and 0-Worker Cloud Connector routing, provisioning WAF/HMAC secrets, or issuing signed URLs with sdk/sign-url.ts."
---

# EAVE — AI Agent Skill

> Public URL: <https://eave.nnz.one/skill.md> · 简体中文: <https://eave.nnz.one/skill.zh.md>
> Documentation index: <https://eave.nnz.one/llms.txt> · Full manual: <https://eave.nnz.one/docs/llms-full.txt> · Nav tree: <https://eave.nnz.one/navigation.json>

## What EAVE Is

EAVE is a zero-runtime-dependency, config-as-code Cloudflare R2 edge gateway built on `cf` (`cloudflare.config.ts`) + `@cloudflare/vite-plugin` + TypeScript (Node.js 24+).

`routes.config.ts` is the single source of truth: `cloudflare.config.ts` derives R2 bindings (`BUCKETS`) and `triggers.fetch` Worker route patterns (`ROUTES`) automatically.

## Choosing the Right Pattern

Pick the lowest-cost option that satisfies the requirement:

1. **Hot 100% public downloads (no per-request logic)**: **Do NOT route through EAVE (0 Worker reqs)**.
   - Standard DNS: bind a custom domain directly to R2 + enable Smart Tiered Cache.
   - Preferred CNAME / Cloudflare for SaaS: bind an internal R2 Custom Domain in the SaaS zone, route via **Cloud Connector**, and keep the host out of `ROUTES` (or narrow `routePatterns` on mixed hosts).
2. **`signed-cdn` (1 Worker req)**: Expiring HMAC links + shared upstream CDN & byte-range cache.
   - Requires `origin` (internal `https://` R2 Custom Domain NOT in `ROUTES`), `secret` (HMAC env var), `GATEWAY_ORIGIN_SECRET` (or custom `originSecretEnv`), and one WAF Custom Rule on the origin zone blocking requests missing `X-R2-Gateway-Secret`.
3. **`private-binding` (1 Worker req)**: Strict private bucket with zero public domain exposure.
   - Requires `bucket` (declared in `BUCKETS`) and `secret`. Forces `Cache-Control: private, no-store` by default.
4. **`public-binding` (2 Worker reqs)**: Multi-domain / multi-prefix public buckets without extra origin domains.
   - Invokes named entrypoint `CachedR2` (Workers Cache + built-in Tiered Cache, isolated by `ctx.props`).
5. **`public-cdn` (1 Worker req)**: Public proxy over an existing HTTPS / R2 Custom Domain origin when you need EAVE prefix mapping, CORS, or Cache-Control rules.

Single-file edge cache cap on Cloudflare Free / Pro / Business plans is **512 MB** (Enterprise default: **5 GB**).

## Preferred IP / Cloudflare for SaaS Rules

Ingress (standard proxied DNS vs Preferred IP / CNAME) is orthogonal to backend presets — **all 4 EAVE presets and zero-Worker Cloud Connector work behind Preferred IPs**:

- On the SaaS transit zone (e.g. `saas.example`), configure a proxied Fallback Origin (e.g. `fallback.saas.example` → `AAAA 100::`) and add a Custom Hostname for the customer domain (TXT validation recommended).
- In `routes.config.ts`, set the `ROUTES` key to the **customer domain** (e.g. `"dl.example.com"`) and set `routeZone` to the **SaaS transit zone** (e.g. `"saas.example"`), NOT the customer domain's zone.
- Point the customer domain DNS via **DNS only (gray cloud)** to the preferred IP (A/AAAA) or preferred CNAME, and verify with `curl --resolve <host>:443:<PREFERRED_IP> https://<host>/...` before switching live DNS.

## Key Files in the Repository

- `routes.config.ts` — Edit `BUCKETS` and `ROUTES` here.
- `cloudflare.config.ts` — Auto-derives R2 bindings, `CachedR2` Workers Cache export, and `triggers.fetch`.
- `src/types.ts` — `RouteConfig`, `RouteRule`, `CorsConfig`, `RoutePreset`.
- `sdk/sign-url.ts` — Zero-dependency Web Crypto `signUrl()` helper (Workers / Node / Bun / Deno). Consumer apps vendor this single file directly (for example: `curl -fsSL https://raw.githubusercontent.com/nowanti/eave/v0.1.0/sdk/sign-url.ts -o src/lib/eave-sign.ts`).
- `scripts/validate-config.ts` — Config validator (`npm run check:config`).

## Critical Rules & Guardrails

- **Never put an internal `origin` hostname into `ROUTES`** (causes a proxy loop; rejected by `check:config` and returns `508` at runtime).
- **Always provision secrets before switching traffic**:
  - `npx cf workers secrets put <SECRET_NAME>`
  - `npx cf workers secrets put GATEWAY_ORIGIN_SECRET` (required for `signed-cdn`, fails closed with `500` if missing).
- **Never auto-set `immutable` on mutable URLs**: public `2xx` responses fall back to `public, max-age=300` unless R2 metadata, `defaultCacheControl`, or `overrideCacheControl` specifies otherwise.
- **`routePatterns` requires `routeZone`** and lets public paths on a mixed domain bypass the Worker completely.
- **`paths` overrides and `?scope=` enforce segment boundaries**: `/covers` matches `/covers` and `/covers/...`, never `/covers-private/...`.
- **Canonical HMAC payload** (5 lines joined by `\n`, HMAC-SHA256, unpadded Base64URL):
  `host.toLowerCase()\ntarget\nexp\ndl_or_empty\nexact_or_prefix`

## Verification Sequence

Always run these commands from the repository root after changing `routes.config.ts` or gateway code:

```bash
npm run check:config
npm run typecheck
npm test
npm run build
```

Push to `main` for automatic deployment via Cloudflare Workers Builds (Build: `npm run check:config && npm run build`, Deploy: `npm run deploy`), or run `npm run deploy` locally. Template-repo users can upgrade from upstream in one click via **Actions → Sync Upstream EAVE → Run workflow** (preserves `routes.config.ts`).
