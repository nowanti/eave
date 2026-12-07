---
title: 签名 URL SDK
linkTitle: 签名 SDK
description: 使用零依赖纯 Web Crypto 的 sdk/sign-url.ts 在 Cloudflare Workers、Node.js、Bun、Deno 中签发无状态 HMAC-SHA256 限时链接，或按规范跨语言实现。
weight: 50
---

需要为 `signed-cdn` 或 `private-binding` 路由签发限时下载链接的业务服务，可直接将 `sdk/sign-url.ts` 复制进业务仓库使用。它**零外部依赖**，完全基于标准 Web Crypto（`crypto.subtle`），在 Cloudflare Workers、Node.js 18+/24+、Bun 与 Deno 中行为完全一致。

## 在业务项目中引入 {#install}

EAVE 采用**单文件复制（Vendor）**方式分发签名 SDK，无需安装或维护额外 npm 包。可直接从最新正式版 Release 拉取该约 110 行的独立文件：

```bash {title="下载 sdk/sign-url.ts 到业务项目"}
curl -fsSL https://github.com/nowanti/eave/releases/latest/download/sign-url.ts -o src/lib/eave-sign.ts
```

如需锁定具体版本，可将路径替换为 `https://github.com/nowanti/eave/releases/download/v0.1.0/sign-url.ts`，或直接从你自己的 EAVE 模板仓库复制 `sdk/sign-url.ts`。如果业务后端采用 Go、Python、Rust、PHP 或 Java，可直接按下方 [规范载荷与跨语言签名协议](#canonical-payload) 实现。

## 基本用法 {#usage}

```ts {title="签发限时下载链接"}
import { signUrl } from "./lib/eave-sign.ts";

const url = await signUrl({
  host: "podcast.example.com",
  path: "/episodes/ep01.mp3",
  secret: process.env.PODCAST_SIGN_KEY!,
  ttlSeconds: 3600,
  downloadName: "节目 01.mp3",
});
```

中文及其他 UTF-8 文件名会自动按 RFC 5987 编码写入 `Content-Disposition` 响应头，并附带安全的 ASCII 回退文件名（`attachment; filename="download.mp3"; filename*=UTF-8''...`）。

## `SignUrlOptions` 参数参考 {#options}

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `host` | `string` | yes | | 目标网关域名（签名前自动转小写，如 `"podcast.example.com"`）。 |
| `path` | `string` | yes | | 待下载的对象路径（若缺少前导 `/` 会自动补齐）。 |
| `secret` | `string` | yes | | 共享 HMAC-SHA256 密钥，需与 `route.secret` 对应的 Worker Secret 一致。 |
| `ttlSeconds` | `number` | | `3600` | 从当前时间起的有效秒数；若同时指定了 `expiresAt` 则以 `expiresAt` 为准。 |
| `expiresAt` | `number` | | | 显式 Unix 过期时间戳（正整数秒）。 |
| `downloadName` | `string` | | | 可选下载文件名，写入 `?dl=` 并参与签名，下载成功时设置 `Content-Disposition: attachment`。 |
| `scopePrefix` | `string` | | | 可选前缀范围（写入 `?scope=`），启用 `prefix` 签名模式以授权该路径段前缀下的全部对象。 |
| `protocol` | `"https" \| "http"` | | `"https"` | 生成链接的协议头。 |
{.fields caption="SignUrlOptions" meta="type required default"}

## 精确路径模式 vs 前缀模式 {#modes}

- **精确模式（默认 `exact`）**：不传 `scopePrefix`。签名绑定到单个解码后的路径（如 `/episodes/ep01.mp3`），路径任意改动都会导致验签失败（`403`）。
- **前缀模式（`scopePrefix`）**：对目录或前缀签名（如 `scopePrefix: "/hls/ep01/"` 或 `"/hls/ep01"`），适合 HLS 播放列表与分片等一组文件复用同一令牌。EAVE 严格执行路径段边界匹配（`matchesPathPrefix`），因此 `/hls/ep01` 绝不会越权放行 `/hls/ep01-private/...`。

```ts {title="HLS / 多资源前缀签名示例"}
const playlistUrl = await signUrl({
  host: "media.example.com",
  path: "/hls/ep01/index.m3u8",
  scopePrefix: "/hls/ep01/",
  secret: process.env.MEDIA_SIGN_KEY!,
  ttlSeconds: 1800,
});
```

## 规范载荷与跨语言签名协议 {#canonical-payload}

使用 Go、Python、Rust、PHP 或 Java 的后端无需依赖 TypeScript，只要按以下契约即可生成与 EAVE 完全兼容的签名 URL。

### 1. 规范化待签字符串 {#canonical-string}

用单个换行符 `\n`（`LF`，`0x0A`）拼接五个字段：

```text
<host.toLowerCase()>
<target>
<exp>
<dl 或空字符串>
<mode: "exact" | "prefix">
```

- **`target`**：`exact` 模式下为解码后的请求路径（以 `/` 开头）；`prefix` 模式下为规范化后的 `scope` 前缀。
- **`exp`**：正整数 Unix 时间戳（秒）。当 `nowSec > exp` 时返回 `403 Signed URL expired`。
- **`dl`**：`?dl=` 的原始解码值；未传入时为空字符串 `""`。

### 2. 计算签名与查询参数 {#query-params}

1. 计算 `HMAC-SHA256(secretBytes, utf8(canonicalPayload))`。
2. 将 32 字节摘要编码为**无填充 Base64URL**（`+` → `-`，`/` → `_`，去掉末尾 `=`）。
3. 拼接查询参数：
   - `exp=<unix-seconds>`（必填）
   - `sig=<base64url-hmac>`（必填）
   - `scope=<prefix>`（`prefix` 模式必填）
   - `dl=<filename>`（可选，需 URL 编码）

> [!NOTE] 查询参数不会破坏上游 CDN 缓存
> 在 `signed-cdn` 路由上，EAVE 在边缘校验完 `?exp&sig&dl&scope` 后，请求内部源站前会清空整个查询串，确保所有有效签名链接命中同一份上游 CDN 缓存。
