---
title: Zero-Worker Public R2 via SaaS + Cloud Connector
linkTitle: Zero-Worker SaaS Routing
description: Serve hot public R2 downloads through Cloudflare for SaaS preferred CNAMEs and Cloud Connector with zero Worker invocations, and split public vs protected paths using routePatterns.
weight: 10
---

If a bucket or path prefix is **100% public** and receives heavy download traffic (such as app installers or public images), routing it through EAVE burns Worker requests on every download (`1` req for `public-cdn`, `2` reqs for `public-binding` → `CachedR2`).

Because R2 Custom Domains create managed read-only proxied DNS records, you cannot point an R2 Custom Domain directly at a gray-cloud preferred CNAME. Instead, combine **Cloudflare for SaaS** with **Cloud Connector** (available on all Cloudflare plans, including Free).

> [!NOTE] Prerequisite
> This guide assumes you have already set up your SaaS transit zone (`saas.example`), Fallback Origin, and Custom Hostname (`dl.example.com`) following the [Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/). If a path requires HMAC verification or private bucket access, route it into EAVE instead of Cloud Connector.

## Traffic Flow {#traffic-flow}

```mermaid
flowchart LR
  Client([Client]) --> DNS[dl.example.com<br/>DNS-only CNAME to Preferred Target]
  DNS --> SaaS[SaaS Zone: saas.example<br/>Custom Hostname: dl.example.com]
  SaaS --> CC[Cloud Connector Rule<br/>Matches host or public path]
  CC --> Origin[r2-public.saas.example<br/>Same-zone R2 Custom Domain]
  Origin --> CDN[Native Cloudflare CDN<br/>+ Smart Tiered Cache] --> R2[(R2 Bucket)]
```

## Setup Steps {#setup-steps}

1. **Bind an R2 Custom Domain inside the SaaS zone**

   Attach a subdomain such as `r2-public.saas.example` on `saas.example` to your R2 bucket. Cloud Connector requires the R2 Custom Domain to live in the **same zone** as the Cloud Connector rule (`r2.dev` is not supported).

2. **Create a Cloud Connector rule in `saas.example`**

   Open **Rules → Cloud Connector** in the Cloudflare Dashboard:
   - **Provider**: Cloudflare R2
   - **Bucket / Host**: `r2-public.saas.example`
   - **Traffic filter**:
     - Whole host: `http.host eq "dl.example.com"`
     - Or narrowed by path: `http.host eq "media.example.com" and starts_with(http.request.uri.path, "/public/")`

3. **Keep EAVE Worker routes off those public paths**

   - For a **dedicated public domain** (`dl.example.com`), omit it from `ROUTES` in `routes.config.ts`.
   - For a **mixed domain** where `/public/*` hits Cloud Connector (0 Worker) and `/episodes/*` goes through EAVE (`signed-cdn` or `private-binding`), narrow `routePatterns`:

   ```ts {title="routes.config.ts"}
   "media.example.com": {
     preset: "signed-cdn",
     origin: "https://r2-media.saas.example",
     secret: "MEDIA_SIGN_KEY",
     routeZone: "saas.example",
     routePatterns: ["media.example.com/episodes/*"],
   }
   ```

   Only `/episodes/*` invokes EAVE; `/public/*` flows straight through Cloud Connector with zero Worker invocations.

4. **Enable Smart Tiered Cache on `saas.example`**

   Open **Caching → Tiered Cache** so edge PoPs share upper-tier cache hits instead of reading R2 independently from every PoP.

5. **Verify on a test Custom Hostname before migrating production**

   - TLS certificate matches `dl.example.com`.
   - Repeat requests return the expected object and `CF-Cache-Status: HIT`.
   - EAVE Worker invocation metrics do **not** increment.
{.steps}
