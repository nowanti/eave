---
title: 源站与优选路由
linkTitle: 源站与优选路由
description: Cloudflare for SaaS 优选 IP 手把手接入、零 Worker Cloud Connector 直连下载、内部 R2 源站 WAF 锁定与 CachedR2 缓存行为指南。
weight: 40
---

EAVE 既可以在单个 Cloudflare Zone 上直接运行，也可以配合 **Cloudflare for SaaS（优选 IP / 优选域名）**、**Cloud Connector（零 Worker 公开直连）** 与 **WAF Custom Rules** 实现高性能、低成本的生产分发：

- 想让 EAVE 配合 **优选 IP / 优选域名**（全部 4 种预设均可）→ 先看 **[优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/)**。
- 想让纯公开热点下载走优选 IP 且 **0 次 Worker 请求** → 看 **[零 Worker 优选直连](/zh/docs/guides/zero-worker-saas/)**。
- 使用 `public-cdn` / `signed-cdn` 时保护内部 R2 源站 → 看 **[内部源站与 WAF](/zh/docs/guides/internal-origin-waf/)**。
- 了解 `public-binding`（`CachedR2`）缓存隔离、计费与 Range 行为 → 看 **[Binding 与 CachedR2](/zh/docs/guides/binding-and-cache/)**。
