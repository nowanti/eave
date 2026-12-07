---
title: Signed URL SDK
linkTitle: Signed URL SDK
description: Issue stateless HMAC-SHA256 expiring download URLs using sdk/sign-url.ts across Cloudflare Workers, Node.js, Bun, and Deno, or implement the canonical signing contract in any language.
weight: 50
---

Services issuing expiring download links for `signed-cdn` or `private-binding` routes can vendor `sdk/sign-url.ts` directly into their codebase. It has **zero dependencies** and uses standard Web Crypto (`crypto.subtle`), working identically in Cloudflare Workers, Node.js 18+/24+, Bun, and Deno.

## Adding the SDK to Your Project {#install}

EAVE distributes the signing SDK via **single-file vendoring** (no external npm package to install or maintain). Fetch the ~110-line standalone module from the latest GitHub Release:

```bash {title="Download sdk/sign-url.ts into your project"}
curl -fsSL https://github.com/nowanti/eave/releases/latest/download/sign-url.ts -o src/lib/eave-sign.ts
```

To pin a specific release tag instead of tracking the latest release, use `https://github.com/nowanti/eave/releases/download/v0.1.0/sign-url.ts`. You can also copy `sdk/sign-url.ts` directly from your EAVE template repository. Backends written in Go, Python, Rust, PHP, or Java can implement the 5-line HMAC-SHA256 contract directly — see [Canonical Payload & Cross-Language Contract](#canonical-payload).

## Basic Usage {#usage}

```ts {title="Issue a signed download URL"}
import { signUrl } from "./lib/eave-sign.ts";

const url = await signUrl({
  host: "podcast.example.com",
  path: "/episodes/ep01.mp3",
  secret: process.env.PODCAST_SIGN_KEY!,
  ttlSeconds: 3600,
  downloadName: "Episode 01.mp3",
});
```

UTF-8 filenames (such as `"节目 01.mp3"`) are automatically formatted as RFC 5987 `Content-Disposition` headers with an ASCII fallback (`attachment; filename="download.mp3"; filename*=UTF-8''...`).

## `SignUrlOptions` Reference {#options}

| Field | Type | Required | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `host` | `string` | yes | | Target gateway hostname (lowercased before signing, e.g. `"podcast.example.com"`). |
| `path` | `string` | yes | | Object path to serve (a leading `/` is added automatically if omitted). |
| `secret` | `string` | yes | | Shared HMAC-SHA256 secret matching the Worker secret named in `route.secret`. |
| `ttlSeconds` | `number` | | `3600` | Lifetime in seconds from now; ignored when `expiresAt` is explicitly provided. |
| `expiresAt` | `number` | | | Explicit Unix expiration timestamp in whole seconds (positive integer). |
| `downloadName` | `string` | | | Optional download filename sent in `?dl=` and bound into the signature to set `Content-Disposition: attachment`. |
| `scopePrefix` | `string` | | | Optional directory/path prefix for `prefix` mode (sent in `?scope=`). Grants access to any object beneath that segment-boundary prefix. |
| `protocol` | `"https" \| "http"` | | `"https"` | URL scheme used in the generated link. |
{.fields caption="SignUrlOptions" meta="type required default"}

## Exact vs Prefix Signing Modes {#modes}

- **Exact mode (default)**: omits `scopePrefix`. The signature covers the single decoded path (for example `/episodes/ep01.mp3`). Any modification to the path invalidates the signature (`403`).
- **Prefix mode (`scopePrefix`)**: signs a directory/path prefix (for example `scopePrefix: "/hls/ep01/"` or `"/hls/ep01"`) so a single token can authorize playlists and segments under that prefix. EAVE enforces strict segment-boundary matching (`matchesPathPrefix`), so `/hls/ep01` never authorizes `/hls/ep01-private/...`.

```ts {title="Prefix-scoped HLS / multi-asset signing"}
const playlistUrl = await signUrl({
  host: "media.example.com",
  path: "/hls/ep01/index.m3u8",
  scopePrefix: "/hls/ep01/",
  secret: process.env.MEDIA_SIGN_KEY!,
  ttlSeconds: 1800,
});
```

## Canonical Payload & Cross-Language Contract {#canonical-payload}

Backends written in Go, Python, Rust, PHP, or Java can generate EAVE-compatible URLs without importing TypeScript.

### 1. Canonical String {#canonical-string}

Join five fields with `\n` (`LF`, `0x0A`):

```text
<host.toLowerCase()>
<target>
<exp>
<dl or empty string>
<mode: "exact" | "prefix">
```

- **`target`**: the decoded request pathname in `"exact"` mode (starting with `/`), or the normalized `scope` prefix in `"prefix"` mode.
- **`exp`**: positive integer Unix timestamp (seconds). Requests with `nowSec > exp` are rejected with `403 Signed URL expired`.
- **`dl`**: raw value of `?dl=` if present, otherwise `""`.

### 2. Signature & Query Parameters {#query-params}

1. Compute `HMAC-SHA256(secretBytes, utf8(canonicalPayload))`.
2. Encode the 32-byte digest with **unpadded Base64URL** (`+` → `-`, `/` → `_`, strip trailing `=`).
3. Append query parameters:
   - `exp=<unix-seconds>` (required)
   - `sig=<base64url-hmac>` (required)
   - `scope=<prefix>` (required in `prefix` mode)
   - `dl=<filename>` (optional, URL-encoded)

> [!NOTE] Query parameters never pollute upstream CDN cache
> On `signed-cdn` routes, EAVE verifies `?exp&sig&dl&scope` at the edge and strips the entire query string before fetching the internal origin — every valid signed URL shares the same CDN cache entry.
