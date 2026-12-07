---
title: 概览与选型
linkTitle: 概览与选型
description: 按真实业务场景快速选出最省钱、最合适的 R2 分发方案，了解接入方式（普通 DNS / 优选 IP）与四种 EAVE 预设的组合关系。
weight: 10
---

EAVE 用于处理需要**逐请求边缘逻辑**的 Cloudflare R2 下载流量：限时防盗链（无状态 HMAC 验签）、同域名按路径区分公开与受保护资源、多存储桶统一路由，或统一 CORS 响应头。

> [!IMPORTANT] 接入方式（普通 DNS vs 优选 IP）与后端模式完全解耦！
> 无论你是用**普通 Cloudflare 橙云直连**，还是通过 **Cloudflare for SaaS 接入优选 IP / 优选域名**，下方**所有方案**（包括零 Worker 直连，以及 EAVE 的全部 4 种预设）都可以自由搭配。详见 [优选 IP 接入指南](/zh/docs/guides/preferred-ip-saas/)。

## 先按你的需求对号入座 {#when-to-use}

优先选择满足需求且 **Worker 请求次数最少**的方案，避免纯公开大流量白白消耗 Workers 免费/付费配额：

| 你想解决什么问题？ | 推荐方案 | 每次下载 Worker 请求数 | 能否配合优选 IP？ | 延伸指南 |
| :--- | :--- | :---: | :---: | :--- |
| **纯公开热点大流量**（客户端安装包、公共图床，无需鉴权） | **绕过 EAVE**：普通直连直接绑 R2 自定义域名；优选线路走 **SaaS + Cloud Connector** | **0** | ✅ 支持 | [零 Worker 优选直连](/zh/docs/guides/zero-worker-saas/) |
| **公开下载，想一个 Worker 管多个桶/多域名，不想配额外源站** | EAVE `public-binding`（经 `CachedR2` 缓存） | **2** | ✅ 支持 | [快速开始](/zh/docs/quickstart/) · [Binding 与 CachedR2](/zh/docs/guides/binding-and-cache/) |
| **已有 R2 自定义域名，想叠加前缀映射 / CORS / 缓存头** | EAVE `public-cdn` → 内部 R2 自定义域名 | **1** | ✅ 支持 | [内部源站与 WAF](/zh/docs/guides/internal-origin-waf/) |
| **限时防盗链 + 多人下载同一文件需共享 CDN 缓存**（播客、网盘、会员资源） | EAVE `signed-cdn` → WAF 密钥头 → 内部 R2 自定义域名 | **1** | ✅ 支持 | [内部源站与 WAF](/zh/docs/guides/internal-origin-waf/) · [签名 SDK](/zh/docs/sdk/) |
| **严格私有文件，存储桶绝不绑任何公网域名** | EAVE `private-binding` → 直连 R2 Binding | **1** | ✅ 支持 | [签名 SDK](/zh/docs/sdk/) · [Binding 与 CachedR2](/zh/docs/guides/binding-and-cache/) |
| **同一域名同时有公开路径和防盗链路径**（如 `/covers/` 公开、`/episodes/` 验签） | 用 `routePatterns` 仅拦截受保护路径（公开路径走 Cloud Connector）或用 `paths` 覆写预设 | **0**（公开）/ **1**（受保护） | ✅ 支持 | [配置参考](/zh/docs/configuration/#path-matching) |

## 四种可组合预设详解 {#presets}

当流量进入 EAVE 后，每个域名（以及 `paths` 下的路径前缀覆盖规则）都按 **访问模式 × 数据来源** 选用四种预设之一：

| 预设 | 访问模式 | 数据来源 | 边缘缓存与 Worker 请求数 | 适用场景 |
| :--- | :--- | :--- | :--- | :--- |
| `public-binding` | 公开 | 通过 `CachedR2` 读取 R2 Binding | 命名入口 Workers Cache（内置 Tiered Cache，通过 `ctx.props` 按桶与策略隔离）；每次下载 **2 次 Worker 请求**（命中时跳过内层 CPU 与 R2 读取） | 轻量多域名 / 多前缀公开桶，不想额外维护源站域名与 WAF |
| `public-cdn` | 公开 | 内部 HTTPS 源站 `fetch()` | 上游 Cloudflare CDN（建议在源站 Zone 开启 Smart Tiered Cache）；**1 次 Worker 请求** | 需要在已有 R2 自定义域名或 HTTPS 源站之上叠加 EAVE 路由、CORS 或前缀映射 |
| `signed-cdn` | 无状态 HMAC（`?exp&sig`） | 内部 HTTPS 源站 `fetch()` | 验签后剥离 `?exp&sig&dl&scope`，使所有签名链接共享上游 CDN 与字节范围缓存；默认强制 `Cache-Control: private, no-store`；**1 次 Worker 请求** | 限时下载链接、播客音频、会员/付费媒体等多用户共享同一大文件的场景 |
| `private-binding` | 无状态 HMAC（`?exp&sig`） | 直连 R2 Binding | 绕过共享缓存；默认强制 `Cache-Control: private, no-store`；原生支持 `Range` / `206` / `304` / `416` 流式传输；**1 次 Worker 请求** | 敏感私有文件桶，要求存储桶零公网域名暴露 |

> [!NOTE] 单文件可缓存体积上限
> 在 Cloudflare Free、Pro 和 Business 套餐下，Workers Cache 与 R2 自定义域名 CDN 的单文件缓存上限均为 **512 MB**（Enterprise 默认 **5 GB**）。超过套餐上限的文件会直接流式透传，不写入缓存。

## 请求流转架构 {#architecture}

可以看到，**接入层（普通 DNS 或优选 IP）**只是决定流量如何进入 Cloudflare Zone；进入 Zone 之后，再按是否命中 Worker 路由决定走 0-Worker 直连还是 EAVE 的四种预设：

```mermaid
flowchart LR
  Client([客户端请求]) --> Ingress{接入方式}
  Ingress -- "普通直连" --> Zone[Cloudflare Zone<br/>橙云代理]
  Ingress -- "优选 IP / 优选 CNAME" --> SaaS[SaaS 中转 Zone<br/>Custom Hostname]
  Zone --> Edge{是否命中<br/>EAVE 路由？}
  SaaS --> Edge
  Edge -- "否（不配 ROUTES 或 routePatterns 绕过）" --> Direct[直连 R2 自定义域名<br/>或 Cloud Connector<br/>0 次 Worker 请求]
  Edge -- "是" --> Router[EAVE 默认入口<br/>路径规范化 · 域名/前缀匹配 · CORS]
  Router -- "public-binding" --> CachedR2[命名入口：CachedR2<br/>Workers Cache + Tiered Cache<br/>2 次 Worker 请求]
  CachedR2 --> R2A[(R2 Binding)]
  Router -- "private-binding" --> AuthA[校验 HMAC]
  AuthA --> R2B[(直连 R2 Binding<br/>1 次 Worker 请求)]
  Router -- "public-cdn" --> OriginA[内部 R2 自定义域名<br/>+ Smart Tiered Cache<br/>1 次 Worker 请求]
  Router -- "signed-cdn" --> AuthB[校验 HMAC<br/>剥离 ?exp&sig&dl&scope<br/>注入 X-R2-Gateway-Secret]
  AuthB --> WAF[源站 Zone WAF 规则] --> OriginB[内部 R2 自定义域名<br/>共享 CDN + Range 缓存<br/>1 次 Worker 请求]
```

## 下一步 {#next-steps}

- 想先跑通第一个下载域名 → 前往 [快速开始](/zh/docs/quickstart/)。
- 想配合优选 IP / 优选域名加速 → 前往 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/)。
- 查看 `BUCKETS`、`ROUTES`、`paths` 与缓存头细节 → 前往 [配置参考](/zh/docs/configuration/)。
