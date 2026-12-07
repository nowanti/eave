---
title: 零 Worker 公开 R2（SaaS + Cloud Connector 优选）
linkTitle: 零 Worker 优选直连
description: 通过 Cloudflare for SaaS 优选 CNAME 与 Cloud Connector 实现热点公开 R2 资源零 Worker 调用下载，并利用 routePatterns 拆分同域名公开与受保护路径。
weight: 10
---

当存储桶或某些路径**完全公开**且下载流量较大（如客户端安装包、公共图片）时，经过 EAVE 会对每次下载消耗 Worker 请求配额（`public-cdn` 为 1 次，`public-binding` → `CachedR2` 为 2 次）。

由于 R2 自定义域名会创建受管只读的橙云代理记录，无法直接把 R2 自定义域名指向灰云优选 CNAME。你可以组合使用 **Cloudflare for SaaS** 与 **Cloud Connector**（Free 等所有套餐均可用）来绕过 Worker。

> [!NOTE] 前置条件
> 本指南假设你已经按 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/) 准备好了 SaaS 中转域名（`saas.example`）、回退源与 Custom Hostname（`dl.example.com`）。如果该路径还需要 HMAC 防盗链或私有桶鉴权，请直接让流量进入 EAVE，无需走 Cloud Connector。

## 流量拓扑 {#traffic-flow}

```mermaid
flowchart LR
  Client([客户端]) --> DNS[dl.example.com<br/>灰云 CNAME 指向优选目标]
  DNS --> SaaS[SaaS Zone：saas.example<br/>Custom Hostname：dl.example.com]
  SaaS --> CC[Cloud Connector 规则<br/>匹配域名或公开路径]
  CC --> Origin[r2-public.saas.example<br/>同 Zone R2 自定义域名]
  Origin --> CDN[原生 Cloudflare CDN<br/>+ Smart Tiered Cache] --> R2[(R2 存储桶)]
```

## 配置步骤 {#setup-steps}

1. **在 SaaS Zone 内绑定 R2 自定义域名**

   在 `saas.example` 下为存储桶绑定子域名（如 `r2-public.saas.example`）。Cloud Connector 要求 R2 自定义域名必须位于与规则**相同的 Zone** 内（不支持 `r2.dev`）。

2. **在 `saas.example` 创建 Cloud Connector 规则**

   前往 Cloudflare 控制台 **Rules → Cloud Connector**：
   - **Provider**：Cloudflare R2
   - **Bucket / Host**：`r2-public.saas.example`
   - **流量过滤表达式**：
     - 整站公开：`http.host eq "dl.example.com"`
     - 按路径公开：`http.host eq "media.example.com" and starts_with(http.request.uri.path, "/public/")`

3. **确保 EAVE Worker 路由不捕获这些公开路径**

   - **纯公开域名**（`dl.example.com`）：直接不写入 `routes.config.ts` 的 `ROUTES`。
   - **混合域名**（`/public/*` 走 Cloud Connector 实现 0 Worker，`/episodes/*` 走 EAVE 鉴权）：配置 `routePatterns` 收窄触发范围：

   ```ts {title="routes.config.ts"}
   "media.example.com": {
     preset: "signed-cdn",
     origin: "https://r2-media.saas.example",
     secret: "MEDIA_SIGN_KEY",
     routeZone: "saas.example",
     routePatterns: ["media.example.com/episodes/*"],
   }
   ```

   这样只有 `/episodes/*` 会触发 Worker，`/public/*` 完全不调用 EAVE。

4. **在 `saas.example` 开启 Smart Tiered Cache**

   前往 **Caching → Tiered Cache** 开启 Smart Tiered Cache，让全球边缘节点共享上层缓存，避免每个 PoP 独立回源 R2。

5. **先用测试 Custom Hostname 验收后再切正式流量**

   - 确认 TLS 证书匹配 `dl.example.com`；
   - 重复请求返回正确对象并出现 `CF-Cache-Status: HIT`；
   - 确认 EAVE Worker 的调用计数**没有**增加。
{.steps}
