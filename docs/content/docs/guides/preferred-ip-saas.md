---
title: Preferred IP Guide (Cloudflare for SaaS)
linkTitle: Preferred IP (SaaS)
description: End-to-end guide to pairing Cloudflare for SaaS preferred IPs or preferred CNAMEs with all four EAVE gateway presets (public, signed, private) and zero-Worker Cloud Connector routing.
weight: 5
---

**Yes — all four EAVE presets (`public-binding`, `public-cdn`, `signed-cdn`, and `private-binding`) work seamlessly with Cloudflare Preferred IPs and Preferred CNAMEs.**

Normally, binding an R2 Custom Domain directly creates a managed, read-only proxied DNS record that cannot point to a preferred IP or gray-cloud CNAME. Using **Cloudflare for SaaS (Custom Hostnames)** solves this cleanly: your customer-facing hostname resolves via gray-cloud DNS to your preferred IP/CNAME, enters your Cloudflare SaaS zone, and triggers EAVE (or bypasses the Worker via Cloud Connector for hot public files).

## Traffic Flow {#architecture}

```mermaid
flowchart LR
  Client([Client]) --> DNS[Customer Domain: dl.example.com<br/>Gray-Cloud DNS → Preferred IP / CNAME]
  DNS --> SaaS[SaaS Zone: saas.example<br/>Custom Hostname: dl.example.com]
  SaaS --> Match{Matches EAVE<br/>Worker Route?}
  Match -- "Yes (routeZone: saas.example)" --> EAVE[EAVE Worker<br/>All 4 Presets Supported<br/>Public / Signed / Private] --> R2A[(R2 Bucket)]
  Match -- "No (hot public bypass)" --> CC[Cloud Connector<br/>0 Worker reqs] --> R2B[(Same-zone R2 Custom Domain)]
```

> [!TIP] EAVE vs Zero-Worker Bypass on Preferred IPs
> - **Need signed expiring links (`signed-cdn` / `private-binding`), multi-bucket routing (`public-binding`), or unified CORS/prefix rules (`public-cdn`)**: route SaaS traffic into EAVE using this guide.
> - **Pure public high-volume downloads (save Worker quota)**: once your SaaS zone is set up here, add a Cloud Connector rule via [Zero-Worker SaaS Routing](/docs/guides/zero-worker-saas/).
> - **Mixed domain**: send public paths through Cloud Connector (`0` Worker reqs) and narrow `routePatterns` so only protected paths invoke EAVE (`1` Worker req).

## Two Domains You Need {#prerequisites}

1. **Customer / Download Domain (e.g. `dl.example.com`)**: the domain users actually download from.
   - Its DNS can be hosted **anywhere** (Cloudflare, Route 53, DNSPod, Alibaba Cloud DNS, etc. — external geo/ISP DNS providers even let you return different preferred IPs per region or carrier).
2. **SaaS Transit Domain (e.g. `saas.example`)**: the Cloudflare zone that hosts Cloudflare for SaaS and EAVE's Worker route triggers.
   - Must be on **Cloudflare** with **SSL/TLS → Custom Hostnames (Cloudflare for SaaS)** enabled (requires a payment method on file; includes **100 free** Custom Hostnames).

## Step-by-Step Setup {#setup-steps}

1. **Configure a Fallback Origin on your SaaS zone (`saas.example`)**

   Cloudflare for SaaS requires an active proxied Fallback Origin before Custom Hostnames work:

   1. Open **Cloudflare Dashboard → `saas.example` → DNS → Records** and add a placeholder record:
      - **Type**: `AAAA`
      - **Name**: `fallback` (`fallback.saas.example`)
      - **IPv6 address**: `100::`
      - **Proxy status**: **Proxied (orange cloud ON)**
   2. Open **`saas.example` → SSL/TLS → Custom Hostnames**, set **Fallback Origin** to `fallback.saas.example`, and wait until its status turns **Active**.

   > Whenever a request matches an EAVE Worker Route (or Cloud Connector rule), Cloudflare handles it at the edge — traffic never hits `100::`.

2. **Point `routeZone` to your SaaS zone in `routes.config.ts` and deploy EAVE**

   > [!IMPORTANT] Most common mistake: which zone goes in `routeZone`?
   > - Put your **customer domain** as the key in `ROUTES` (`"dl.example.com"`).
   > - Set `routeZone` to your **SaaS transit zone (`"saas.example"`)**, NOT the customer domain's zone! Preferred-IP traffic enters Cloudflare through `saas.example`.

   Choose whichever preset fits your bucket:

   ```ts {title="routes.config.ts (pick the preset you need)"}
   export const BUCKETS = {
     RELEASES: "my-releases",
     PRIVATE_FILES: "private-files",
   } as const;

   export type BucketBindingKey = keyof typeof BUCKETS;

   export const ROUTES = {
     // Option A: Public downloads with zero extra origin setup
     "dl.example.com": {
       preset: "public-binding",
       bucket: "RELEASES",
       routeZone: "saas.example", // ← Must be your SaaS zone
     },

     // Option B: Expiring signed links + shared CDN cache (podcasts, paid media)
     // "podcast.example.com": {
     //   preset: "signed-cdn",
     //   origin: "https://r2-podcast.saas.example", // Bind internal R2 custom domain + WAF in saas.example
     //   secret: "PODCAST_SIGN_KEY",
     //   routeZone: "saas.example",
     // },

     // Option C: Strictly private bucket (zero public origin)
     // "private.example.com": {
     //   preset: "private-binding",
     //   bucket: "PRIVATE_FILES",
     //   secret: "PRIVATE_SIGN_KEY",
     //   routeZone: "saas.example",
     // },
   } satisfies Record<string, RouteConfig<BucketBindingKey>>;
   ```

   Validate and deploy (if using `signed-cdn` or `private-binding`, provision secrets first with `npx cf workers secrets put <SECRET_NAME>`):

   ```bash
   npm run check:config
   npm run build
   npm run deploy
   ```

   Verify under **`saas.example` → Workers Routes** that `dl.example.com/* → eave` has been created.

3. **Add `dl.example.com` as a Custom Hostname in `saas.example`**

   1. Open **`saas.example` → SSL/TLS → Custom Hostnames → Add Custom Hostname**.
   2. Enter `dl.example.com` as the **Custom Hostname**.
   3. Choose **TXT validation** for zero-downtime certificate issuance before switching DNS.
   4. Add both TXT records shown in the dashboard (Certificate validation TXT + Hostname pre-validation TXT) at your **customer domain's DNS provider** (`example.com`).
   5. Wait a few minutes until both **Certificate status** and **Hostname status** show **Active**.

4. **Test your preferred IP with `curl --resolve` before changing live DNS**

   Verify TLS, SaaS routing, EAVE, and R2 end-to-end against a preferred IP right from your terminal:

   ```bash
   curl -i --resolve dl.example.com:443:<PREFERRED_IP> https://dl.example.com/hello.txt
   ```

   Confirm that:
   - TLS succeeds with a certificate matching `dl.example.com`;
   - Public routes return `HTTP/2 200` with the expected file;
   - Signed routes (`signed-cdn` / `private-binding`) return `403` without a signature and `200` with a valid signed URL.

5. **Switch your customer domain DNS to your Preferred IP or Preferred CNAME**

   At your **customer domain's DNS provider** (`example.com`), create the record for `dl.example.com`:

   - **Option 1 (Preferred CNAME)**: add a **CNAME** record pointing to your preferred target hostname.
   - **Option 2 (Preferred IPs)**: add **A / AAAA** records pointing directly to your preferred IPs (or carrier/geo-specific records if your DNS provider supports split views).

   > [!WARNING] Keep the orange cloud OFF if your customer domain is also on Cloudflare!
   > The record for `dl.example.com` must be **DNS only (gray cloud)**. Enabling Cloudflare Proxy (orange cloud) overrides your preferred IP/CNAME with Cloudflare's default anycast IP.
{.steps}

## Troubleshooting {#troubleshooting}

| Symptom | Likely Cause | Fix |
| :--- | :--- | :--- |
| **`Error 1001: DNS resolution error`** | Custom Hostname in `saas.example` is not `Active` yet, or hostname spelling does not match | Check `saas.example` → Custom Hostnames until both Certificate and Hostname statuses are `Active` |
| **`Error 522 / 523` or timeout** | Traffic entered `saas.example` but **missed the EAVE Worker Route** and fell through to `100::` | Check `routeZone` in `routes.config.ts` — it **must be `saas.example`**, not your customer domain; re-run `npm run deploy` |
| **`404 Not Found`** | EAVE ran, but no route matched the host or the object key does not exist in R2 | Double-check the `ROUTES` key (must match request host) and the R2 object key (including any `keyPrefix`) |
| **`500 Internal Server Error`** | Missing Worker Secret on a `signed-cdn` or `private-binding` route (EAVE fails closed) | Run `npx cf workers secrets put <SECRET_NAME>` (plus `GATEWAY_ORIGIN_SECRET` for `signed-cdn`) |
| Traffic ignores preferred IP | Customer domain on Cloudflare still has orange cloud enabled | Switch `dl.example.com` DNS record to **DNS only (gray cloud)** |

## Next Steps {#next-steps}

- Want **0 Worker requests** on hot public paths over preferred IPs → continue to [Zero-Worker SaaS Routing](/docs/guides/zero-worker-saas/).
- Using `signed-cdn` for expiring links → lock down your internal R2 origin with [Internal Origin & WAF](/docs/guides/internal-origin-waf/).
