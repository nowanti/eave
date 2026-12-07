---
name: eave-gateway
description: "配置、校验、加固并接入 EAVE（Edge Access & Verified Egress）——基于官方 Cloudflare CLI（cf）的声明式 Cloudflare R2 边缘网关。适用于在 routes.config.ts 中新增存储桶或路由、在四种预设与零 Worker Cloud Connector 之间选型、配置 WAF/HMAC 密钥，以及使用 sdk/sign-url.ts 签发限时下载链接。"
---

# EAVE — AI Agent 技能文件

> 公开地址：<https://eave.nnz.one/skill.zh.md> · English：<https://eave.nnz.one/skill.md>
> 文档索引：<https://eave.nnz.one/zh/llms.txt> · 整册全文：<https://eave.nnz.one/zh/docs/llms-full.txt> · 结构化导航：<https://eave.nnz.one/zh/navigation.json>

## EAVE 是什么

EAVE 是基于 `cf`（`cloudflare.config.ts`）+ `@cloudflare/vite-plugin` + TypeScript（Node.js 24+）构建的零运行时依赖、配置即代码 Cloudflare R2 边缘网关。

`routes.config.ts` 是单一事实来源：`cloudflare.config.ts` 自动从 `BUCKETS` 与 `ROUTES` 派生所有 R2 绑定与 `triggers.fetch` Worker 路由触发器。

## 架构选型决策

优先选择满足需求且 Worker 调用成本最低的方案：

1. **热点纯公开下载（无需逐请求逻辑）**：**不要经过 EAVE（0 次 Worker 请求）**。
   - 标准 DNS：自定义域名直绑 R2 + 开启 Smart Tiered Cache。
   - 优选 CNAME / Cloudflare for SaaS：在 SaaS Zone 绑定内部 R2 自定义域名，通过 **Cloud Connector** 路由；纯公开域名不写入 `ROUTES`，混合域名用 `routePatterns` 仅拦截受保护路径。
2. **`signed-cdn`（1 次 Worker 请求）**：限时 HMAC 签名 + 共享上游 CDN 与字节范围缓存。
   - 必填 `origin`（不可出现在 `ROUTES` 中的内部 `https://` R2 自定义域名）、`secret`（HMAC 环境变量名）、`GATEWAY_ORIGIN_SECRET`（或自定义 `originSecretEnv`），并在源站 Zone 配单条 WAF Custom Rule 拦截缺少 `X-R2-Gateway-Secret` 的请求。
3. **`private-binding`（1 次 Worker 请求）**：严格私有存储桶，零公网域名暴露。
   - 必填 `bucket`（在 `BUCKETS` 中声明）与 `secret`，默认强制 `Cache-Control: private, no-store`。
4. **`public-binding`（2 次 Worker 请求）**：多域名 / 多前缀公开桶，不想额外维护源站域名。
   - 内部调用命名入口 `CachedR2`（Workers Cache + 内置 Tiered Cache，通过 `ctx.props` 隔离）。
5. **`public-cdn`（1 次 Worker 请求）**：代理已有 HTTPS / R2 自定义域名源站，叠加 EAVE 路径前缀、CORS 或缓存规则。

Cloudflare Free / Pro / Business 套餐下边缘单文件可缓存上限为 **512 MB**（Enterprise 默认 **5 GB**）。

## 优选 IP / Cloudflare for SaaS 接入规则

接入层（普通橙云 DNS vs 优选 IP/优选 CNAME）与上述预设完全解耦——**全部 4 种 EAVE 预设及零 Worker Cloud Connector 均支持优选 IP**：

- SaaS 中转域名（如 `saas.example`）需先配置橙云 Fallback Origin（如 `fallback.saas.example` → `AAAA 100::`）并为业务域名添加 Custom Hostname（推荐 TXT 验证）。
- `routes.config.ts` 中 `ROUTES` 的键为**业务域名**（如 `"dl.example.com"`），而 `routeZone` **必须填 SaaS 中转域名**（如 `"saas.example"`），切勿填业务域名自身 Zone。
- 业务域名 DNS 使用 **DNS only（灰云）** 指向优选 IP（A/AAAA）或优选域名（CNAME），先用 `curl --resolve <host>:443:<优选IP> https://<host>/...` 验证后再切换正式解析。

## 仓库关键文件

- `routes.config.ts` — 维护 `BUCKETS` 与 `ROUTES`。
- `cloudflare.config.ts` — 自动派生 R2 绑定、`CachedR2` 缓存入口与 `triggers.fetch`。
- `src/types.ts` — `RouteConfig`、`RouteRule`、`CorsConfig`、`RoutePreset` 类型定义。
- `sdk/sign-url.ts` — 零依赖 Web Crypto `signUrl()` 签名函数（Workers / Node / Bun / Deno 通用）。业务项目可直接单文件复制到本地使用（例如：`curl -fsSL https://raw.githubusercontent.com/nowanti/eave/v0.1.0/sdk/sign-url.ts -o src/lib/eave-sign.ts`）。
- `scripts/validate-config.ts` — 静态配置校验脚本（`npm run check:config`）。

## 关键约束与避坑

- **切勿将内部 `origin` 域名写入 `ROUTES`**（会形成代理回环，`check:config` 会拦截，运行时返回 `508`）。
- **切流量前务必先写入 Worker Secret**：
  - `npx cf workers secrets put <SECRET_NAME>`
  - `npx cf workers secrets put GATEWAY_ORIGIN_SECRET`（`signed-cdn` 必需，缺失时 fail-closed 返回 `500`）。
- **绝不对可变 URL 自动设 `immutable`**：公开 `2xx` 响应默认兜底 `public, max-age=300`，除非 R2 元数据、`defaultCacheControl` 或 `overrideCacheControl` 显式指定。
- **使用 `routePatterns` 时必须同时填写 `routeZone`**，可让混合域名上的公开路径完全绕过 Worker。
- **`paths` 覆盖与 `?scope=` 严格校验路径段边界**：`/covers` 匹配 `/covers` 与 `/covers/...`，绝不匹配 `/covers-private/...`。
- **规范 HMAC 载荷**（5 行 `\n` 拼接，HMAC-SHA256，无填充 Base64URL）：
  `host.toLowerCase()\ntarget\nexp\ndl_or_empty\nexact_or_prefix`

## 改动后必须运行的验证流程

修改 `routes.config.ts` 或网关源码后，在仓库根目录依次执行：

```bash
npm run check:config
npm run typecheck
npm test
npm run build
```

确认无误后推送到 `main` 由 Cloudflare Workers Builds 自动部署（Build：`npm run check:config && npm run build`，Deploy：`npm run deploy`），或在本地执行 `npm run deploy`。使用模板建仓的用户升级上游时，直接运行 GitHub **Actions → Sync Upstream EAVE → Run workflow**（不会改动 `routes.config.ts`）。
