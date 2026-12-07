---
title: Internal R2 Origin & WAF Lockdown
linkTitle: Internal Origin & WAF
description: Configure internal R2 Custom Domains, Smart Tiered Cache, and a single shared WAF Custom Rule for public-cdn and signed-cdn presets.
weight: 20
---

The `public-cdn` and `signed-cdn` presets proxy requests (**1 Worker request**) to an internal HTTPS origin — typically an R2 Custom Domain on your auxiliary zone such as `https://r2-podcast.saas.example`.

## Step 1: Bind an Internal R2 Custom Domain {#bind-origin}

1. Attach a dedicated internal subdomain (for example `r2-podcast.saas.example`) to your R2 bucket.
2. **Do not** add this internal hostname to `ROUTES` in `routes.config.ts`. `npm run check:config` guards against proxy loops, and the runtime also returns `508 Loop Detected` if `origin` matches the incoming host.
3. Enable **Smart Tiered Cache** on `saas.example` so global PoPs share upper-tier cache entries for signed downloads.

> [!NOTE] Single-file cache cap
> Free, Pro, and Business plans cap CDN-cached object size at **512 MB** per file. Larger objects stream through without caching.

## Step 2: Lock Down `signed-cdn` Origins with One WAF Rule {#waf-lockdown}

For `signed-cdn` routes, prevent direct access to `r2-*.saas.example` from bypassing HMAC verification:

1. **Provision the origin secret on the Worker**

   Generate a high-entropy random secret and upload it via `cf` **before** routing live traffic to `signed-cdn`:

   ```bash
   npx cf workers secrets put GATEWAY_ORIGIN_SECRET
   ```

   If a route sets a custom `originSecretEnv`, upload that secret name instead. Missing origin secrets on `signed-cdn` **fail closed with `500`**.

2. **Create one shared WAF Custom Rule on `saas.example`**

   A single rule covers every internal `r2-*.saas.example` origin subdomain:

   - **Expression**:
     ```text
     (http.host wildcard "r2-*.saas.example" and http.request.headers["x-r2-gateway-secret"][0] ne "<YOUR_SECRET>")
     ```
   - **Action**: `Block` (`403`)
{.steps}

## Why This Architecture Works So Well {#how-it-works}

- **WAF runs before cache and R2**: external requests without `X-R2-Gateway-Secret` are blocked immediately with `403`.
- **Shared CDN + byte-range cache**: after EAVE verifies `?exp&sig`, `handleCdnBackend` strips the entire query string (`?exp&sig&dl&scope`) before calling `origin`, so every signed link for `/episodes/ep01.mp3` hits the exact same upstream CDN object and byte-range cache.
- **No secret or origin leaks on redirects**: upstream requests use `redirect: "manual"`. Any upstream `3xx` response other than `304` is rejected with `502 Bad Gateway` and `Cache-Control: no-store`.
- **Forwarded request headers**: EAVE forwards `range`, `if-range`, `if-none-match`, `if-modified-since`, `if-match`, `if-unmodified-since`, and `accept-encoding` cleanly to the upstream CDN.
