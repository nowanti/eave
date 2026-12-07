---
title: R2 Binding、SaaS 接入与 CachedR2 缓存
linkTitle: Binding 与 CachedR2
description: 将 Cloudflare for SaaS 自定义主机名接入 EAVE（public-binding / private-binding），并详解 CachedR2 Workers Cache 隔离、计费与 RFC 9110 Range 处理。
weight: 30
---

当流量需要直接经过 EAVE 且不想额外维护内部源站域名时（例如零公网暴露的 `private-binding`，或基于 `CachedR2` 的轻量多域名 `public-binding`），可直接把域名接入 Worker。

## 搭配普通域名或优选 IP 接入 {#saas-ingress}

`public-binding` 与 `private-binding` 既支持普通 Cloudflare 单域名直连（见 [快速开始](/zh/docs/quickstart/)），也完全支持通过 **Cloudflare for SaaS** 配合优选 IP / 优选域名使用：

- 只需在 `routes.config.ts` 将 `routeZone` 设为你的 SaaS 中转域名（如 `"saas.example"`），并在该 SaaS Zone 创建对应的 Custom Hostname 即可。
- 完整的回退源（Fallback Origin）、TXT 证书验证、`curl --resolve` 测试与灰云 DNS 切换步骤，请参阅 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/)。

## `public-binding`（`CachedR2`）缓存隔离与计费 {#cached-r2}

EAVE 将 Worker 刻意拆分为两个入口：

- **默认导出（不开启缓存）**：每次请求都执行域名匹配、路径规范化、CORS 与 HMAC 验签。
- **命名入口 `CachedR2`（`cache: { enabled: true }`）**：仅由 `public-binding` 路由通过 `ctx.exports.CachedR2({ props })` 调用，并使用剥离查询参数后的内部规范 URL（`https://r2.internal/<encodedKey>`）。

核心行为与保障：

- **多域名 / 多桶强隔离**：Workers Cache 的缓存键包含入口名 + `ctx.props`（`bucket`、`defaultCacheControl`、`overrideCacheControl`）+ 规范路径，不同域名、存储桶或缓存策略绝不会串缓存。
- **内置 Tiered Cache**：Workers Cache 自带分层缓存，无需在 Zone 手动开启 Smart Tiered Cache。
- **透传条件与范围头**：EAVE 会将 `range`、`if-range`、`if-none-match`、`if-modified-since`、`if-match` 与 `if-unmodified-since` 透传给 `CachedR2`。
- **请求数计费**：Cloudflare 同时计入外层网关请求与内层 `ctx.exports.CachedR2` 调用（每次下载 **2 次 Worker 请求**）；缓存命中时可省去内层 CPU 时间与 R2 Class B 读取费用。

> [!TIP] 大流量公开文件怎么更省？
> 若公开存储桶请求量很高且不需要 EAVE 的动态路由、CORS 或前缀映射，建议切换至[零 Worker 优选直连](/zh/docs/guides/zero-worker-saas/)（0 次 Worker 请求）或 `public-cdn`（1 次 Worker 请求）。

## RFC 9110 字节范围与条件请求支持 {#range-handling}

`private-binding` 与 `public-binding` 共用 `handleBindingBackend`（`src/backends/binding.ts`），直接基于 R2 实现完整的 RFC 9110 流式传输语义：

- **`HEAD` 请求**：调用 `bucket.head(key)`，支持 `If-None-Match`（`304`）且不传输响应体。
- **前置条件优先级（RFC 9110 §13.2.2）**：在解析 `Range` 之前先评估 `If-Match`（`412 Precondition Failed`）与 `If-None-Match`（`304 Not Modified`）。
- **单段 `206 Partial Content`**：完整支持 `bytes=start-end`、`bytes=start-` 与后缀 `bytes=-length`，并校验 `If-Range`（ETag 或 HTTP 日期）；多段 Range 按 R2/CDN 惯例平稳回退为完整 `200 OK`。
- **不可满足的范围（`416`）**：返回 `Content-Range: bytes */<size>` 与 `Cache-Control: no-store`，且剥离对象元数据避免错误响应被误缓存。
