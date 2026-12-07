---
title: R2 Binding, SaaS Ingress & CachedR2
linkTitle: Binding & CachedR2
description: Route Cloudflare for SaaS custom hostnames into EAVE for public-binding and private-binding presets, and understand CachedR2 Workers Cache isolation, billing, and RFC 9110 Range handling.
weight: 30
---

When traffic should pass directly through EAVE without setting up an internal origin domain (for `private-binding` with zero public exposure, or lightweight multi-domain `public-binding` via `CachedR2`), bind your domains directly to the Worker.

## Standard DNS or Preferred IP (SaaS) Ingress {#saas-ingress}

Both `public-binding` and `private-binding` work with standard single-zone Cloudflare DNS (see [Quickstart](/docs/quickstart/)) as well as **Cloudflare for SaaS** preferred IPs / preferred CNAMEs:

- Simply set `routeZone` in `routes.config.ts` to your SaaS transit zone (e.g. `"saas.example"`) and create the Custom Hostname in that zone.
- For the complete step-by-step setup (Fallback Origin, TXT validation, `curl --resolve` testing, and gray-cloud DNS cutover), see the [Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/).

## How `public-binding` (`CachedR2`) Caches Safely {#cached-r2}

EAVE intentionally splits its Worker into two entrypoints:

- **Default export (uncached)**: handles hostname lookup, path normalization, CORS, and HMAC checks on every request.
- **Named `CachedR2` entrypoint (`cache: { enabled: true }`)**: invoked exclusively by `public-binding` routes via `ctx.exports.CachedR2({ props })` using an internal canonical URL (`https://r2.internal/<encodedKey>` with query parameters stripped).

Key guarantees:

- **Multi-domain & multi-bucket isolation**: Workers Cache keys include entrypoint + `ctx.props` (`bucket`, `defaultCacheControl`, `overrideCacheControl`) + canonical path, so different domains, buckets, or cache policies never collide.
- **Built-in Tiered Cache**: Workers Cache includes Tiered Cache automatically — no zone-level Smart Tiered Cache toggle is required.
- **Forwarded conditional headers**: EAVE forwards `range`, `if-range`, `if-none-match`, `if-modified-since`, `if-match`, and `if-unmodified-since` into `CachedR2`.
- **Request accounting**: Cloudflare counts both the outer gateway request and the cached `ctx.exports.CachedR2` invocation (**2 Worker requests** per download). Cache hits eliminate inner Worker CPU time and R2 Class B reads.

> [!TIP] High-volume public files?
> If a public bucket serves very high request volume and does not need EAVE routing, CORS, or prefix mapping, switch it to [Zero-Worker SaaS + Cloud Connector](/docs/guides/zero-worker-saas/) (`0` Worker reqs) or `public-cdn` (`1` Worker req).

## RFC 9110 Range & Conditional Request Handling {#range-handling}

Both `private-binding` and `public-binding` share `handleBindingBackend` (`src/backends/binding.ts`), which implements full RFC 9110 streaming semantics directly against R2:

- **`HEAD` requests**: call `bucket.head(key)` and support `If-None-Match` (`304`) without transferring a body.
- **Precondition precedence (RFC 9110 §13.2.2)**: evaluates `If-Match` (`412 Precondition Failed`) and `If-None-Match` (`304 Not Modified`) **before** serving a `Range` request.
- **Single-range `206 Partial Content`**: supports `bytes=start-end`, `bytes=start-`, and suffix `bytes=-length`, honoring `If-Range` (ETag or HTTP-date). Multi-range headers fall back cleanly to full `200 OK` per standard R2/CDN convention.
- **Unsatisfiable ranges (`416`)**: returns `Content-Range: bytes */<size>` and `Cache-Control: no-store` without leaking object metadata headers.
