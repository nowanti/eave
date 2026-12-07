---
title: 安全与运维
linkTitle: 安全与运维
description: Worker 密钥管理、fail-closed 安全保障、路径加固、重定向与回环拦截、HTTP 状态码速查与上线检查清单。
weight: 60
---

EAVE 从设计上贯彻 **fail-closed** 原则，避免在配置遗漏或上游异常时泄漏内部源站域名、源站密钥或缓存错误响应。

## 管理 Worker 密钥 {#secrets}

在切入正式流量前，通过 `cf` 写入所有签名密钥（`route.secret`）与源站锁定密钥（`GATEWAY_ORIGIN_SECRET` 或自定义的 `originSecretEnv`）：

```bash
# signed-cdn 或 private-binding 的 HMAC 签名密钥
npx cf workers secrets put PODCAST_SIGN_KEY

# signed-cdn 配合 WAF 规则使用的源站共享密钥
npx cf workers secrets put GATEWAY_ORIGIN_SECRET
```

业务后端调用 `sdk/sign-url.ts` 中的 `signUrl()` 时，必须使用与 Worker 中完全一致的签名密钥。

## 内置安全保障 {#security-guarantees}

- **密钥缺失默认 Fail-Closed**：当 `signed-cdn` / `private-binding` 路由缺少 `secret`，或 `signed-cdn` 缺少 `originSecretEnv` 时，EAVE 立即返回 `500`，绝不降级放行或向源站发送未鉴权请求。
- **常量时间 HMAC 验签**：基于原生 `crypto.subtle.verify("HMAC", ...)`（SHA-256）；过期、格式非法、越权或签名不匹配均返回 `403` 与 `Cache-Control: private, no-store`。
- **路径规范化与穿越拦截**：`normalizeRequestPath` 仅解码一次，拒绝非法百分号编码、空字节（`\0`）与上级目录穿越（`..`），直接返回 `400 Bad Request`。
- **严格路径段边界匹配**：`route.paths` 覆盖与签名 `?scope=` 范围校验均按路径段边界匹配（`/covers` 绝不匹配 `/covers-private`）。
- **拦截上游 `3xx` 重定向**：`handleCdnBackend` 强制使用 `fetch(..., { redirect: "manual" })`，任何非 `304` 的 `3xx` 响应都转为 `502 Bad Gateway` 并附加 `Cache-Control: no-store`，防止 `X-R2-Gateway-Secret` 或内部源站域名外泄。
- **双重代理回环防护**：构建前由 `npm run check:config` 静态拦截，运行时若 `origin` 域名等于入口 Host 也直接返回 `508 Loop Detected`。
- **安全的下载文件名清洗**：`sanitizeDownloadFilename` 自动过滤换行符（CR/LF）、空字节、路径分隔符与双引号，防止响应头注入。

## HTTP 状态码速查 {#status-codes}

| 状态码 | 触发条件 | Cache-Control 行为 |
| :---: | :--- | :--- |
| `200` / `206` | 完整下载或字节范围（Range）下载成功 | 公开预设按三级优先级（`override` → 元数据/源站 → `default`）；签名预设为 `private, no-store` 或 `private-remaining` |
| `204` | 已配置 `cors` 时的 `OPTIONS` 预检请求 | 无响应体；返回允许的请求头与 CORS 策略 |
| `304` | 命中 `If-None-Match` / `If-Modified-Since` 条件缓存 | 保留原有元数据/上游头（仅在配置了 `overrideCacheControl` 时覆盖）；签名预设遵循 `signedCacheControl` |
| `400` | 非法百分号编码、`\0` 空字节或 `..` 目录穿越 | 不附加公开兜底缓存头 |
| `403` | 缺少、非法、过期或校验失败的 HMAC 签名，或路径超出 `?scope=` 范围 | 始终为 `private, no-store` |
| `404` | `ROUTES` 中未配置的域名、空对象路径（`/`）或 R2 中不存在该对象 | 不附加公开兜底缓存头 |
| `405` | 非 `GET` / `HEAD`（或未开 `cors` 时的 `OPTIONS`）方法 | 返回 `Allow: GET, HEAD` |
| `412` | `If-Match` 或 `If-Unmodified-Since` 前置条件不满足（Binding 后端） | 剥离对象元数据；`Cache-Control: no-store` |
| `416` | 无法满足的 `Range` 请求（Binding 后端） | 剥离对象元数据；`Content-Range: bytes */<size>`，`Cache-Control: no-store` |
| `500` | 缺少 `secret`、`signed-cdn` 缺少 `originSecretEnv`、缺少 `bucket`/`origin` 或 R2 绑定缺失 | 绝不公开缓存 |
| `502` | 上游 CDN 返回了非 `304` 的意外 `3xx` 重定向 | 始终为 `no-store` |
| `508` | 上游 `origin` 域名与当前请求域名相同 | 在发出上游 `fetch()` 前中止回环 |

## 上线前运维检查清单 {#deploy-checklist}

1. 执行 `npm run check:config && npm run typecheck && npm test && npm run build` 全部通过。
2. 确认目标 Cloudflare Worker 已写入全部必需的签名与源站密钥（`npx cf workers secrets list`）。
3. 直接请求 `signed-cdn` 的内部源站域名（不带 `X-R2-Gateway-Secret`），确认 WAF 返回 `403`。
4. 切换正式 DNS 前，依次验证有效签名链接、过期链接（`403`）、`Range: bytes=0-15`（`206`）与 `CF-Cache-Status` 缓存状态。
{.steps}
