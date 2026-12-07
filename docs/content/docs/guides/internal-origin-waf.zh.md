---
title: 内部 R2 源站与 WAF 锁定
linkTitle: 内部源站与 WAF
description: 为 public-cdn 与 signed-cdn 配置内部 R2 自定义域名、Smart Tiered Cache 与单条共享 WAF 自定义规则。
weight: 20
---

`public-cdn` 与 `signed-cdn` 预设通过 **1 次 Worker 请求** 将流量代理至内部 HTTPS 源站——通常是挂载在辅助 Zone 上的内部 R2 自定义域名（如 `https://r2-podcast.saas.example`）。

## 第一步：绑定内部 R2 自定义域名 {#bind-origin}

1. 为 R2 存储桶绑定一个专用内部子域名（例如 `r2-podcast.saas.example`）。
2. **切勿**将该内部域名加入 `routes.config.ts` 的 `ROUTES`：`npm run check:config` 会拦截代理回环，运行时也会在 `origin` 域名与入口 Host 一致时返回 `508 Loop Detected`。
3. 在 `saas.example` 开启 **Smart Tiered Cache**，让全球边缘 PoP 共享签名下载的上层缓存。

> [!NOTE] 单文件缓存上限
> Free、Pro、Business 套餐下 CDN 单文件缓存上限为 **512 MB**，超出该体积的对象会直接流式透传。

## 第二步：用单条 WAF 规则锁定 `signed-cdn` 源站 {#waf-lockdown}

对于 `signed-cdn` 路由，必须防止外部绕过签名直接访问 `r2-*.saas.example`：

1. **向 Worker 写入源站密钥**

   生成高熵随机密钥，在切换正式流量前通过 `cf` 写入 Worker：

   ```bash
   npx cf workers secrets put GATEWAY_ORIGIN_SECRET
   ```

   若路由自定义了 `originSecretEnv`，则写入对应变量名。`signed-cdn` 缺少源站密钥时默认 **fail-closed 返回 `500`**。

2. **在 `saas.example` 创建一条共享 WAF Custom Rule**

   单条规则即可保护所有 `r2-*.saas.example` 内部源站子域：

   - **表达式**：
     ```text
     (http.host wildcard "r2-*.saas.example" and http.request.headers["x-r2-gateway-secret"][0] ne "<YOUR_SECRET>")
     ```
   - **动作**：`Block`（`403`）
{.steps}

## 为什么这套架构兼顾安全与命中率 {#how-it-works}

- **WAF 位于缓存与 R2 之前**：外部不携带 `X-R2-Gateway-Secret` 的直连请求会被立即拦截为 `403`。
- **共享 CDN 与字节范围缓存**：EAVE 验签通过后，`handleCdnBackend` 会剥离全部查询参数（`?exp&sig&dl&scope`）再请求 `origin`，因此不同用户拿到的 `/episodes/ep01.mp3` 签名链接都命中同一份上游 CDN 缓存与 Range 缓存。
- **严防重定向泄漏源站或密钥**：上游 `fetch()` 使用 `redirect: "manual"`，任何非 `304` 的 `3xx` 响应都会被拦截为 `502 Bad Gateway` 并附加 `Cache-Control: no-store`。
- **完整透传条件与范围请求头**：EAVE 向前透传 `range`、`if-range`、`if-none-match`、`if-modified-since`、`if-match`、`if-unmodified-since` 与 `accept-encoding`。
