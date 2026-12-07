---
title: Security & Operations
linkTitle: Security & Operations
description: Secret management, fail-closed guarantees, path hardening, redirect and loop protection, HTTP status code reference, and operational verification for EAVE.
weight: 60
---

EAVE is engineered to fail closed and avoid leaking internal origins, secrets, or cached error states.

## Managing Worker Secrets {#secrets}

Provision every signing key (`route.secret`) and origin secret (`GATEWAY_ORIGIN_SECRET` or custom `originSecretEnv`) using `cf` before sending live traffic:

```bash
# Signing key for signed-cdn or private-binding
npx cf workers secrets put PODCAST_SIGN_KEY

# Shared origin lock secret for signed-cdn WAF rules
npx cf workers secrets put GATEWAY_ORIGIN_SECRET
```

Use the exact same signing secret in your application backend when calling `signUrl()` from `sdk/sign-url.ts`.

## Built-In Security Guarantees {#security-guarantees}

- **Fail-closed secrets**: If a `signed-cdn` or `private-binding` route's `secret` is not provisioned in `env`, or if a `signed-cdn` route's `originSecretEnv` is missing, EAVE immediately returns `500` rather than serving unprotected traffic or sending unauthenticated upstream requests.
- **Constant-time HMAC verification**: Uses native `crypto.subtle.verify("HMAC", ...)` with SHA-256. Expired, malformed, out-of-scope, or invalid signatures return `403` with `Cache-Control: private, no-store`.
- **Path normalization & traversal rejection**: `normalizeRequestPath` decodes once and rejects malformed percent-encoding, null bytes (`\0`), and parent-directory traversal (`..`) segments with `400 Bad Request`.
- **Strict segment-boundary prefixes**: Both `route.paths` overrides and signed `?scope=` checks enforce segment boundaries (`/covers` never matches `/covers-private`).
- **Upstream `3xx` redirect blocking**: `handleCdnBackend` calls `fetch(..., { redirect: "manual" })`. Any upstream `3xx` status other than `304` returns `502 Bad Gateway` with `Cache-Control: no-store`, ensuring neither `X-R2-Gateway-Secret` nor internal origin hostnames leak to clients.
- **Proxy loop protection**: Checked statically in `npm run check:config` and enforced at runtime with `508 Loop Detected` if `origin` hostname equals the request hostname.
- **Safe `Content-Disposition` filenames**: `sanitizeDownloadFilename` strips CR/LF/NUL/path separators and double quotes to prevent header injection.

## HTTP Status Code Reference {#status-codes}

| Status | Trigger Condition | Cache-Control Behavior |
| :---: | :--- | :--- |
| `200` / `206` | Successful full or byte-range object download | Public precedence (`override` → metadata/origin → `default`), or `private, no-store` / `private-remaining` for signed routes |
| `204` | `OPTIONS` preflight when `cors` is configured | No body; exposes allowed headers and CORS policy |
| `304` | Conditional `If-None-Match` / `If-Modified-Since` match | Preserves existing metadata/origin headers (applies `overrideCacheControl` if set); signed routes follow `signedCacheControl` |
| `400` | Malformed percent-encoding, `\0` null byte, or `..` path traversal | No public fallback cache |
| `403` | Missing/malformed/expired/invalid HMAC signature or path outside `?scope=` | Always `private, no-store` |
| `404` | Unknown hostname in `ROUTES`, empty object key (`/`), or missing R2 object | No public fallback cache |
| `405` | Method other than `GET`, `HEAD` (or `OPTIONS` with `cors`) | Returns `Allow: GET, HEAD` |
| `412` | `If-Match` or `If-Unmodified-Since` precondition failed (Binding backend) | Strips object metadata; `Cache-Control: no-store` |
| `416` | Unsatisfiable `Range` header (Binding backend) | Strips object metadata; `Content-Range: bytes */<size>`, `Cache-Control: no-store` |
| `500` | Missing `secret`, missing `originSecretEnv` (`signed-cdn`), missing `bucket`/`origin`, or unbound R2 env | Never cached publicly |
| `502` | Upstream CDN returned an unexpected `3xx` redirect (other than `304`) | Always `no-store` |
| `508` | Upstream `origin` hostname equals incoming request hostname | Loop aborted before outbound `fetch()` |

## Operational Checklist Before Deploying {#deploy-checklist}

1. Run `npm run check:config && npm run typecheck && npm test && npm run build`.
2. Confirm all required signing and origin secrets exist on the target Cloudflare Worker (`npx cf workers secrets list`).
3. Verify `signed-cdn` internal origins return `403` when requested directly without `X-R2-Gateway-Secret`.
4. Test signed URLs, expired URLs (`403`), `Range: bytes=0-15` (`206`), and `CF-Cache-Status` headers before switching production DNS.
{.steps}
