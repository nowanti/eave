---
title: 配置参考
linkTitle: 配置参考
description: BUCKETS、ROUTES、RouteConfig、RouteRule、CorsConfig、路径前缀匹配、Cache-Control 三级优先级与 cloudflare.config.ts 自动派生的完整参考。
weight: 30
---

`routes.config.ts` 是 EAVE 的单一事实来源。你只需维护 `BUCKETS` 与 `ROUTES`，`cloudflare.config.ts` 会自动派生所有 Cloudflare R2 绑定与 `triggers.fetch` Worker 路由触发器。

## `BUCKETS` 存储桶映射 {#buckets}

声明所有供 `public-binding` 或 `private-binding` 路由访问的 R2 存储桶：

```ts {title="routes.config.ts"}
export const BUCKETS = {
  RELEASES: "my-releases",
  ASSETS: "my-assets",
  PRIVATE_FILES: "private-files",
} as const;

export type BucketBindingKey = keyof typeof BUCKETS;
```

- **键（Key）**（如 `RELEASES`）：Worker `env` 中的绑定变量名，供 `route.bucket` 引用。
- **值（Value）**（如 `"my-releases"`）：Cloudflare 账号中真实的 R2 存储桶名称。

## `RouteConfig` 字段参考 {#route-config}

`ROUTES` 中每一条记录将一个域名（大小写不敏感匹配，如 `"dl.example.com"`）映射到 `RouteConfig<BucketBindingKey>`：

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `preset` | `"public-binding" \| "public-cdn" \| "signed-cdn" \| "private-binding"` | yes | | 网关预设，决定访问鉴权模式与后端数据来源。 |
| `bucket` | `BucketBindingKey` | | | 在 `BUCKETS` 中声明的 R2 绑定键名；`public-binding` 与 `private-binding` 必填。 |
| `origin` | `string` | | | 内部 `https://` 源站地址（通常为内部 R2 自定义域名）；`public-cdn` 与 `signed-cdn` 必填，且不可与 `ROUTES` 中任何域名重名。 |
| `secret` | `string` | | | 存放 HMAC 签名密钥的 Worker Secret 环境变量名；`signed-cdn` 与 `private-binding` 必填。 |
| `originSecretEnv` | `string` | | `"GATEWAY_ORIGIN_SECRET"` | 访问 WAF 锁定 CDN 源站时注入的源站密钥环境变量名。 |
| `originSecretHeader` | `string` | | `"X-R2-Gateway-Secret"` | 发送给上游 `origin` 的源站密钥请求头名称。 |
| `keyPrefix` | `string` | | | 可选路径前缀，会自动拼接到 R2 对象 Key 或上游路径之前（自动规范化斜杠）。 |
| `defaultCacheControl` | `string` | | `"public, max-age=300"` | 公开响应（`2xx`）在 R2 元数据与上游源站均未提供 `Cache-Control` 时的兜底值。 |
| `overrideCacheControl` | `string` | | | 显式覆盖公开预设（`public-binding` / `public-cdn`）在 `2xx` 与 `304` 响应上的 `Cache-Control`，优先级高于对象元数据与上游响应头。 |
| `signedCacheControl` | `"private, no-store" \| "private-remaining"` | | `"private, no-store"` | 签名/私有预设在 `2xx` 与 `304` 响应上的客户端缓存策略；设为 `"private-remaining"` 时输出 `private, max-age=<剩余秒数>`。 |
| `cors` | `CorsConfig` | | | 可选 CORS 响应头与 `OPTIONS` 预检处理配置。 |
| `routeZone` | `string` | | | 所属 Cloudflare Zone 名称，`cloudflare.config.ts` 据此自动注册 `triggers.fetch`。 |
| `routePatterns` | `string[]` | | `[${host}/*]` | 收窄在 `routeZone` 上注册的 Worker 路由规则（需同时配置 `routeZone`）；未命中的路径完全绕过 EAVE。 |
| `paths` | `Record<string, Partial<RouteRule>>` | | | 按路径前缀覆盖主路由规则，采用路径段边界最长前缀匹配。 |
{.fields caption="RouteConfig & RouteRule" meta="type required default"}

## `CorsConfig` 字段参考 {#cors-config}

在域名或路径规则中启用 `cors` 后，EAVE 会在路由出口统一附加 CORS 响应头（覆盖正常与错误响应），并对 `OPTIONS` 预检请求返回 `204 No Content`。

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- | :--- |
| `allowOrigin` | `string` | yes | | `Access-Control-Allow-Origin` 的值（如 `"*"` 或 `"https://app.example.com"`）。 |
| `allowMethods` | `string[]` | | `["GET", "HEAD", "OPTIONS"]` | 拼接输出到 `Access-Control-Allow-Methods`。 |
| `maxAge` | `number` | | | 可选的 `Access-Control-Max-Age` 预检缓存秒数。 |
{.fields caption="CorsConfig" meta="type required default"}

EAVE 会自动通过 `Access-Control-Expose-Headers` 暴露 `Accept-Ranges, Content-Range, ETag, Content-Disposition`，并在 `OPTIONS` 预检响应中允许 `Range, If-Range, If-None-Match, If-Modified-Since, If-Match, If-Unmodified-Since`。

## 路径前缀匹配规则（`paths`） {#path-matching}

`paths` 中的前缀必须以 `/` 开头，按规范化后的请求路径执行**最长前缀优先**且严格校验**路径段边界**：

- `/covers/` 只匹配 `/covers/ep01.jpg`，绝不会误命中 `/covers-private/ep01.jpg`。
- `/latest.json`（不带尾斜杠）匹配 `/latest.json` 及 `/latest.json/...`，绝不会误命中 `/latest.json.bak`。
- 命中后的覆盖规则与宿主域名规则浅合并（`{ ...route, ...override }`），因此一个 `signed-cdn` 域名可以仅对 `/covers/` 覆写 `{ preset: "public-cdn" }`，自动继承同一 `origin`。

```ts {title="同域名混配签名路径与公开路径"}
"podcast.example.com": {
  preset: "signed-cdn",
  origin: "https://r2-podcast.saas.example",
  secret: "PODCAST_SIGN_KEY",
  routeZone: "saas.example",
  paths: {
    "/covers/": { preset: "public-cdn" },
    "/feed.xml": {
      preset: "public-cdn",
      overrideCacheControl: "public, max-age=60",
    },
  },
},
```

## Cache-Control 缓存策略 {#cache-control}

### 公开预设（`public-binding` / `public-cdn`） {#cache-public}

在 `2xx` 响应上严格遵循三级优先级：

1. 路由级 `rule.overrideCacheControl`（如已设置）
2. R2 对象 HTTP 元数据或上游源站自带的 `Cache-Control`（例如 `latest.json` 上的 `no-store`）
3. 兜底值：`rule.defaultCacheControl ?? "public, max-age=300"`（5 分钟，**绝不自动加 `immutable`**）

- `4xx` / `5xx` 响应绝不会套用公开兜底缓存头；Binding 后端返回 `412` 与 `416` 时会剥离对象元数据并强制写入 `Cache-Control: no-store`。
- `304 Not Modified` 保留原有元数据或上游头（仅在配置了 `overrideCacheControl` 时覆盖），不会凭空伪造新的默认 TTL。
- 仅在 URL 严格不可变（如带内容哈希或版本号）时，再通过对象元数据或路径级 `defaultCacheControl` 显式启用 `public, max-age=31536000, immutable`。

### 签名与私有预设（`signed-cdn` / `private-binding`） {#cache-signed}

- 默认对所有响应输出 `Cache-Control: private, no-store`，避免中间代理或浏览器在过期后继续保留受保护内容。
- 设置 `signedCacheControl: "private-remaining"` 后，客户端浏览器可在签名剩余有效期内私有缓存 `2xx` / `304` 响应（`private, max-age=<remainingSeconds>`）。
- 验签失败（`403`）始终返回 `Cache-Control: private, no-store`。

## `cloudflare.config.ts` 自动派生与静态校验 {#validation}

`cloudflare.config.ts` 保持默认导出不开启缓存（确保多域名路由、CORS 与 HMAC 验签每次执行），仅在命名入口 `CachedR2` 上开启 Workers Cache：

```ts {title="cloudflare.config.ts（节选）"}
exports: {
  CachedR2: exports.worker({
    cache: { enabled: true },
  }),
},
triggers: routeTriggers, // 自动派生自 ROUTES[*].routeZone 与 routePatterns
env: r2Bindings,         // 自动派生自 BUCKETS
```

每次构建前运行 `npm run check:config`（`scripts/validate-config.ts`）会自动校验：

- 所有 `*-binding` 路由与 `paths` 覆盖引用的 `bucket` 均已在 `BUCKETS` 中声明。
- 所有 `*-cdn` 路由与 `paths` 覆盖均具备合法 `https://` 源站，且源站域名不在 `ROUTES` 中（杜绝代理回环）。
- 所有 `signed-cdn` 与 `private-binding` 规则均填写了非空 `secret` 环境变量名。
- 配置了 `routePatterns` 时必须同时声明 `routeZone`，且所有 `paths` 键均以 `/` 开头。
