---
title: Overview & Presets
linkTitle: Overview & Presets
description: Match your R2 delivery requirements to the lowest-cost setup, understand how ingress (standard DNS vs Preferred IP) composes with EAVE's four presets, and know when to bypass the Worker.
weight: 10
---

EAVE is built for Cloudflare R2 download traffic that needs **per-request edge logic**: expiring anti-hotlink links (stateless HMAC verification), mixing public and protected paths on one domain, routing multiple buckets under one Worker, or adding unified CORS headers.

> [!IMPORTANT] Ingress (Standard DNS vs Preferred IP) is completely decoupled from backend mode!
> Whether you use **standard orange-cloud Cloudflare DNS** or route through **Cloudflare for SaaS Preferred IPs / Preferred CNAMEs**, **every single mode below** — both zero-Worker direct R2 and all four EAVE presets — works seamlessly. See the [Preferred IP (SaaS) Guide](/docs/guides/preferred-ip-saas/).

## Pick by Use Case {#when-to-use}

Always choose the option with the **fewest Worker requests** that meets your requirements so hot public traffic does not burn Worker quotas unnecessarily:

| What are you trying to do? | Recommended Setup | Worker Reqs / Download | Works with Preferred IP? | Guide |
| :--- | :--- | :---: | :---: | :--- |
| **Hot 100% public downloads** (installers, public images, no auth needed) | **Bypass EAVE**: direct R2 Custom Domain (standard DNS) or **SaaS + Cloud Connector** (preferred IP) | **0** | ✅ Yes | [Zero-Worker SaaS Routing](/docs/guides/zero-worker-saas/) |
| **Public downloads across multiple buckets/domains with zero origin setup** | EAVE `public-binding` (via `CachedR2`) | **2** | ✅ Yes | [Quickstart](/docs/quickstart/) · [Binding & CachedR2](/docs/guides/binding-and-cache/) |
| **Layer prefix mapping, CORS, or cache headers over an existing R2 domain** | EAVE `public-cdn` → internal R2 Custom Domain | **1** | ✅ Yes | [Internal Origin & WAF](/docs/guides/internal-origin-waf/) |
| **Expiring signed links + shared CDN cache** (podcasts, courses, paid media) | EAVE `signed-cdn` → WAF secret header → internal R2 Custom Domain | **1** | ✅ Yes | [Internal Origin & WAF](/docs/guides/internal-origin-waf/) · [Signed URL SDK](/docs/sdk/) |
| **Strictly private files with zero public origin exposure** | EAVE `private-binding` → direct R2 Binding | **1** | ✅ Yes | [Signed URL SDK](/docs/sdk/) · [Binding & CachedR2](/docs/guides/binding-and-cache/) |
| **Same domain mixing public & signed paths** (e.g. public `/covers/`, signed `/episodes/`) | Narrow `routePatterns` so public paths hit Cloud Connector, or override with `paths` | **0** (public) / **1** (signed) | ✅ Yes | [Configuration Reference](/docs/configuration/#path-matching) |

## Four Composable Presets {#presets}

When a request enters EAVE, each host (or `paths` prefix override) selects one of four presets organized by **Access Mode × Data Source**:

| Preset | Access | Data Source | Edge Cache & Request Count | Best For |
| :--- | :--- | :--- | :--- | :--- |
| `public-binding` | Public | R2 Binding via `CachedR2` | Named entrypoint Workers Cache (built-in Tiered Cache, isolated per bucket/policy via `ctx.props`); **2 Worker reqs** per download (cache hits skip inner CPU & R2 reads) | Lightweight multi-domain / multi-prefix public buckets without extra origin domains |
| `public-cdn` | Public | Internal HTTPS Origin `fetch()` | Upstream Cloudflare CDN (enable Smart Tiered Cache on origin zone); **1 Worker req** | Public paths that need EAVE routing, CORS, or prefix mapping over an existing R2 Custom Domain or HTTPS origin |
| `signed-cdn` | Stateless HMAC (`?exp&sig`) | Internal HTTPS Origin `fetch()` | Strips `?exp&sig&dl&scope` so all signed links share upstream CDN + byte-range cache; defaults to `Cache-Control: private, no-store`; **1 Worker req** | Expiring links, podcasts, paid/member media where many users download the same asset |
| `private-binding` | Stateless HMAC (`?exp&sig`) | R2 Binding (direct) | Bypasses shared cache; defaults to `Cache-Control: private, no-store`; native `Range` / `206` / `304` / `416` streaming; **1 Worker req** | Sensitive private buckets with zero public domain exposure |

> [!NOTE] Cacheable file size limit
> Both Workers Cache and R2 Custom Domain CDN on Cloudflare Free, Pro, and Business plans cap single-file cache size at **512 MB** (Enterprise defaults to **5 GB**). Larger files stream cleanly through without being cached.

## Request Flow Architecture {#architecture}

Notice how **ingress (standard DNS vs Preferred IP)** simply controls how traffic enters your Cloudflare zone; once inside, routing decides between zero-Worker bypass or one of EAVE's four presets:

```mermaid
flowchart LR
  Client([Client Request]) --> Ingress{Ingress Method}
  Ingress -- "Standard DNS" --> Zone[Cloudflare Zone<br/>Proxied Orange Cloud]
  Ingress -- "Preferred IP / CNAME" --> SaaS[SaaS Zone<br/>Custom Hostname]
  Zone --> Edge{Matches EAVE<br/>Worker Route?}
  SaaS --> Edge
  Edge -- "No (omitted or bypassed via routePatterns)" --> Direct[Direct R2 Custom Domain<br/>or Cloud Connector<br/>0 Worker reqs]
  Edge -- "Yes" --> Router[EAVE Default Entrypoint<br/>Normalize Path · Match Host/Paths · CORS]
  Router -- "public-binding" --> CachedR2[Named Entrypoint: CachedR2<br/>Workers Cache + Tiered Cache<br/>2 Worker reqs]
  CachedR2 --> R2A[(R2 Binding)]
  Router -- "private-binding" --> AuthA[Verify HMAC]
  AuthA --> R2B[(R2 Binding Direct<br/>1 Worker req)]
  Router -- "public-cdn" --> OriginA[Internal R2 Custom Domain<br/>+ Smart Tiered Cache<br/>1 Worker req]
  Router -- "signed-cdn" --> AuthB[Verify HMAC<br/>Strip ?exp&sig&dl&scope<br/>Inject X-R2-Gateway-Secret]
  AuthB --> WAF[Origin Zone WAF Rule] --> OriginB[Internal R2 Custom Domain<br/>Shared CDN + Range Cache<br/>1 Worker req]
```

## Next Steps {#next-steps}

- Deploy your first R2 download domain in 5 minutes → [Quickstart](/docs/quickstart/).
- Route traffic through Preferred IPs / Preferred CNAMEs → [Preferred IP (SaaS) Guide](/docs/guides/preferred-ip-saas/).
- Inspect every `BUCKETS`, `ROUTES`, `paths`, and `Cache-Control` field → [Configuration Reference](/docs/configuration/).
