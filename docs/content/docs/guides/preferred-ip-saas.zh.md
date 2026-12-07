---
title: 优选 IP 接入指南（Cloudflare for SaaS）
linkTitle: 优选 IP 接入
description: 手把手教程：通过 Cloudflare for SaaS 让 EAVE 全部四种预设（公开、签名防盗链、私有桶）及零 Worker 公开下载均支持优选 IP / 优选域名。
weight: 5
---

**可以！EAVE 全部四种模式（`public-binding`、`public-cdn`、`signed-cdn`、`private-binding`）都可以配合 Cloudflare 优选 IP / 优选域名使用。**

为什么平时直接给 R2 绑定自定义域名无法用优选 IP？因为 R2 自定义域名会在 DNS 里强制创建一条只读的橙云代理记录，你不能把它改成指向优选 IP 或优选 CNAME。通过 **Cloudflare for SaaS（自定义主机名）**，就能把业务域名的流量先引到优选 IP，再进入你的 Cloudflare SaaS Zone 触发 EAVE Worker（或走 Cloud Connector 零 Worker 直连）。

## 流量拓扑一览 {#architecture}

```mermaid
flowchart LR
  Client([用户]) --> DNS[业务域名：dl.example.com<br/>灰云 DNS → 优选 IP / 优选 CNAME]
  DNS --> SaaS[SaaS 中转域名：saas.example<br/>Custom Hostname：dl.example.com]
  SaaS --> Match{命中 EAVE<br/>Worker Route？}
  Match -- "是（routeZone: saas.example）" --> EAVE[EAVE Worker<br/>支持全部 4 种预设<br/>公开 / 防盗链 / 私有桶] --> R2A[(R2 存储桶)]
  Match -- "否（纯公开热点，绕过 Worker）" --> CC[Cloud Connector<br/>0 次 Worker 请求] --> R2B[(同 Zone R2 自定义域名)]
```

> [!TIP] 什么时候走 EAVE，什么时候绕过 EAVE？
> - **需要防盗链签名（`signed-cdn` / `private-binding`）、多桶统一管理（`public-binding`）或自定义 CORS/前缀（`public-cdn`）**：按本页教程让 SaaS 流量进入 EAVE Worker。
> - **纯公开热点大流量（不想花 Worker 请求额度）**：完成本页的 SaaS 中转配置后，再按 [零 Worker 优选直连](/zh/docs/guides/zero-worker-saas/) 配一条 Cloud Connector 规则即可。
> - **同域名混用**：公开路径走 Cloud Connector（0 Worker），受保护路径用 `routePatterns` 交给 EAVE（1 Worker）。

## 准备两个域名 {#prerequisites}

1. **业务域名（例如 `dl.example.com`）**：真正发给用户的下载域名。
   - 它的 DNS **托管在哪里都可以**（Cloudflare、DNSPod、阿里云 DNS、华为云 DNS 等均可；如果托管在 DNSPod / 阿里云 DNS，还可以按电信/联通/移动分线路填写不同优选 IP）。
2. **SaaS 中转域名（例如 `saas.example`）**：专门用于承载 Cloudflare for SaaS 与 EAVE Worker 路由。
   - 必须托管在 **Cloudflare** 上，并在 **SSL/TLS → Custom Hostnames** 免费开通 **Cloudflare for SaaS**（首次开通需要绑定支付方式，免费额度包含 **100 个** Custom Hostname，对绝大多数场景完全够用）。

## 手把手配置步骤 {#setup-steps}

1. **在 SaaS 中转域名（`saas.example`）配置回退源（Fallback Origin）**

   Cloudflare for SaaS 要求先设置一个橙云回退源，Custom Hostname 才会生效：

   1. 进入 Cloudflare 控制台 → `saas.example` → **DNS → Records**，新增一条占位记录：
      - **Type**：`AAAA`
      - **Name**：`fallback`（完整域名为 `fallback.saas.example`）
      - **IPv6 address**：`100::`
      - **Proxy status**：**Proxied（橙云开启）**
   2. 进入 `saas.example` → **SSL/TLS → Custom Hostnames**，将 **Fallback Origin** 设为 `fallback.saas.example`，等待状态变为 **Active**。

   > 只要流量命中了 EAVE Worker 路由（或 Cloud Connector），请求会在 Cloudflare 边缘直接被接管，永远不会真的回源到 `100::`。

2. **在 `routes.config.ts` 中绑定到 SaaS 中转域名并部署 EAVE**

   > [!IMPORTANT] 最容易踩的坑：`routeZone` 填哪一个域名？
   > - `ROUTES` 的**键**填你的**业务域名**（`"dl.example.com"`）。
   > - `routeZone` **必须填 SaaS 中转域名（`"saas.example"`）**，而不是业务域名所在的 Zone！因为优选 IP 接入的流量是从 `saas.example` 这个 Zone 进入 Cloudflare 的。

   按你的需要任选一种预设写入 `routes.config.ts`：

   ```ts {title="routes.config.ts（按需任选其一）"}
   export const BUCKETS = {
     RELEASES: "my-releases",
     PRIVATE_FILES: "private-files",
   } as const;

   export type BucketBindingKey = keyof typeof BUCKETS;

   export const ROUTES = {
     // 场景 A：公开下载（免配内部源站）
     "dl.example.com": {
       preset: "public-binding",
       bucket: "RELEASES",
       routeZone: "saas.example", // ← 关键：填 SaaS 中转域名
     },

     // 场景 B：限时防盗链 + 共享 CDN 缓存（播客 / 网盘 / 会员大文件）
     // "podcast.example.com": {
     //   preset: "signed-cdn",
     //   origin: "https://r2-podcast.saas.example", // 需先在 saas.example 绑 R2 自定义域名并配 WAF
     //   secret: "PODCAST_SIGN_KEY",
     //   routeZone: "saas.example",
     // },

     // 场景 C：严格私有桶（零公网源站暴露）
     // "private.example.com": {
     //   preset: "private-binding",
     //   bucket: "PRIVATE_FILES",
     //   secret: "PRIVATE_SIGN_KEY",
     //   routeZone: "saas.example",
     // },
   } satisfies Record<string, RouteConfig<BucketBindingKey>>;
   ```

   执行校验与部署（如果选了 `signed-cdn` 或 `private-binding`，记得先用 `npx cf workers secrets put <SECRET_NAME>` 写入密钥）：

   ```bash
   npm run check:config
   npm run build
   npm run deploy
   ```

   部署后，在 `saas.example` → **Workers Routes** 确认已出现 `dl.example.com/* → eave`。

3. **在 `saas.example` 添加 Custom Hostname（`dl.example.com`）**

   1. 进入 `saas.example` → **SSL/TLS → Custom Hostnames → Add Custom Hostname**。
   2. **Custom Hostname** 填入 `dl.example.com`。
   3. **Certificate validation method** 推荐选 **TXT validation**（支持在切 DNS 前提前签好证书，实现零停机切换）。
   4. 点击保存后，点开刚创建的记录，按界面提示去 **业务域名（`example.com`）的 DNS 服务商** 添加两条 TXT 记录：
      - **Certificate validation TXT**（用于签发 HTTPS 证书）
      - **Hostname pre-validation TXT**（用于验证域名所有权）
   5. 等待几分钟，刷新看到 **Certificate status** 与 **Hostname status** 均变为 **Active**。

4. **不改正式 DNS，先用 `curl --resolve` 测试优选 IP**

   在真正修改线上 DNS 前，直接在本机指定一个优选 IP 验证整条链路（TLS 证书 + SaaS 路由 + EAVE + R2）：

   ```bash
   curl -i --resolve dl.example.com:443:<你的优选IP> https://dl.example.com/hello.txt
   ```

   验收要点：
   - TLS 握手正常，证书域名匹配 `dl.example.com`；
   - 公开路由返回 `HTTP/2 200` 与正确文件内容；
   - 签名路由（`signed-cdn` / `private-binding`）不带签名返回 `403`，带有效签名链接返回 `200`。

5. **正式将业务域名 DNS 指向优选 IP / 优选域名**

   测试通过后，在 **业务域名（`example.com`）的 DNS 服务商** 为 `dl.example.com` 添加解析记录：

   - **方式 1（指向优选域名）**：添加 **CNAME** 记录指向你的优选域名（如 `cf.example-preferred.net`）。
   - **方式 2（直接填优选 IP）**：添加 **A / AAAA** 记录指向优选 IP（若使用 DNSPod / 阿里云 DNS 等，可按运营商线路分别填写）。

   > [!WARNING] 如果业务域名也托管在 Cloudflare，务必关闭橙云！
   > 必须设为 **DNS only（灰云）**。如果开了橙云代理，请求会走 Cloudflare 默认分配的 IP，你填的优选 IP / 优选域名会直接失效。
{.steps}

## 常见问题排查 {#troubleshooting}

| 现象 | 常见原因 | 解决方法 |
| :--- | :--- | :--- |
| 访问报错 **`Error 1001: DNS resolution error`** | `saas.example` 里的 Custom Hostname 还没 `Active`，或业务域名拼写不一致 | 检查 `saas.example` → Custom Hostnames，确认 Certificate 与 Hostname 状态均为 `Active` |
| 返回 **`Error 522 / 523`** 或直接超时 | 请求进了 `saas.example`，但**没命中 EAVE Worker 路由**，掉到了 `100::` 回退源 | 检查 `routes.config.ts` 的 `routeZone` 是否填成了业务域名；**必须填 `saas.example`**，改完重新 `npm run deploy` |
| 返回 **`404 Not Found`** | EAVE 已触发，但 `ROUTES` 中没有匹配该域名，或 R2 桶里没有对应路径对象 | 核对 `ROUTES` 键名（与请求 Host 一致）和 R2 桶内的真实对象 Key（注意 `keyPrefix`） |
| 返回 **`500 Internal Server Error`** | `signed-cdn` / `private-binding` 缺少 Worker Secret（EAVE 默认 fail-closed） | 执行 `npx cf workers secrets put <SECRET_NAME>`（`signed-cdn` 还需写入 `GATEWAY_ORIGIN_SECRET`） |
| `ping` / 抓包发现没走优选 IP | 业务域名在 Cloudflare 上误开了橙云代理 | 把业务域名 `dl.example.com` 的解析记录改为 **DNS only（灰云）** |

## 下一步 {#next-steps}

- 如果有纯公开热点下载想做到 **0 次 Worker 请求** → 继续阅读 [零 Worker 优选直连（Cloud Connector）](/zh/docs/guides/zero-worker-saas/)。
- 如果使用 `signed-cdn` 防盗链 → 继续阅读 [内部 R2 源站与 WAF 锁定](/zh/docs/guides/internal-origin-waf/) 防止绕过网关直连源站。
