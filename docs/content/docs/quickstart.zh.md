---
title: 快速开始
linkTitle: 快速开始
description: 无需本地环境，5 分钟通过 GitHub 模板仓库 + Cloudflare Workers Builds 完成 EAVE 纯云端部署与 push 自动更新；也提供本地 CLI 开发与上游升级指引。
weight: 20
---

本教程带你从零跑通一个最简单的场景：**把你 Cloudflare 账号里的一个 R2 存储桶，通过你自己的域名（例如 `dl.example.com`）公开下载出来，并且后续改配置 push 即自动更新。**

> [!NOTE] EAVE 是什么形态？
> EAVE 是一个**自托管的 GitHub 模板仓库**（不是第三方托管服务，也不是需要 `npm install` 到业务代码里的库）。你只需在 GitHub 点一次 **Use this template** 建自己的私有仓库，在网页修改 `routes.config.ts` 并关联 Cloudflare Workers Builds，**全程无需在本机安装 Node.js 或命令行工具**。

## 开始前的准备 {#prerequisites}

- 一个 **GitHub 账号**
- 一个 **Cloudflare 账号**，已开通 **R2** 并创建了至少一个存储桶（下文以 `my-releases` 为例）
- 一个托管在 Cloudflare 上的域名（下文以 `example.com` 为例）

> [!TIP] 想直接配合「优选 IP / 优选域名」使用？
> 先按下面第 1–3 步把仓库和 Workers Builds 接通，然后直接跳到 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/) ——唯一区别是 `routeZone` 填你的 SaaS 中转域名，且业务域名 DNS 走灰云优选记录。

## 方式一：纯云端部署（推荐，零本地环境，push 自动更新） {#cloud-setup}

1. **在 GitHub 上使用模板创建你自己的仓库**

   打开 [EAVE GitHub 仓库](https://github.com/nowanti/eave)，点击右上角绿色按钮 **Use this template → Create a new repository**：
   - 强烈建议选择 **Private（私有仓库）**，避免将你的域名、存储桶名与内部源站配置暴露在公网。
   - *(如果你更在意点击 GitHub 原生「Sync fork」按钮一键同步上游且不介意配置公开，也可以改为点击 **Fork**。)*

2. **直接在 GitHub 网页编辑 `routes.config.ts`**

   在你刚建好的仓库里点开根目录的 `routes.config.ts`，点击右上角铅笔图标（Edit），把存储桶名、对外访问域名和 `routeZone` 改成你的真实信息，然后点击 **Commit changes** 提交到 `main` 分支：

   ```ts {title="routes.config.ts"}
   import type { RouteConfig } from "./src/types.ts";

   export const BUCKETS = {
     // 左边是代码里的引用名（可自定义），右边是 Cloudflare R2 控制台里的真实桶名
     RELEASES: "my-releases",
   } as const;

   export type BucketBindingKey = keyof typeof BUCKETS;

   export const ROUTES = {
     // 对外提供下载的域名
     "dl.example.com": {
       preset: "public-binding", // 最省心的公开模式，无需额外配置源站域名
       bucket: "RELEASES",       // 对应上面 BUCKETS 里的键名
       routeZone: "example.com", // 该域名所属的 Cloudflare Zone（配合优选 IP 时填 SaaS 中转域名）
     },
   } satisfies Record<string, RouteConfig<BucketBindingKey>>;
   ```

3. **关联 Cloudflare Workers Builds（自动构建与 push 自动更新）**

   打开 Cloudflare 控制台 → **Workers & Pages → Create → Continue with Git**：
   1. 授权并选中你刚创建的私有仓库（Cloudflare Workers Builds 默认镜像已内置 **Node.js 24**，无需额外配置版本）。
   2. 在构建设置中填入：
      - **Build command**：`npm run check:config && npm run build`
      - **Deploy command**：`npm run deploy`
   3. *(重要 · API Token 权限)*：如果要让 `routes.config.ts` 中的 `routeZone` 自动注册 Worker Route，请在 Builds 的 **API Token** 项中选择或创建一个包含 **Workers Scripts (Edit)**、**Workers R2 Storage (Read)**、**Workers Routes (Edit)** 与 **Zone (Read)** 权限的 Token（如果使用默认 Token 且提示无权写路由，也可以直接在 `example.com` → **Workers Routes** 手动添加一次 `dl.example.com/* → eave`）。
   4. 点击 **Save and Deploy** 等待首次部署成功。

   > 从现在起，**每次你在 GitHub 网页改完 `routes.config.ts` 并提交（push 到 `main`），Cloudflare 都会自动校验配置、重新构建并部署更新！**

4. **给 `dl.example.com` 添加一条橙云 DNS 占位记录**

   Cloudflare Worker Route 只会拦截**经过 Cloudflare 代理（橙云）**的流量。前往 Cloudflare 控制台 → `example.com` → **DNS → Records** 添加一条占位记录：

   - **Type**：`AAAA`
   - **Name**：`dl`
   - **IPv6 address**：`100::`
   - **Proxy status**：**Proxied（橙云开启）**

   > 请求命中 `dl.example.com/*` 后会由 EAVE Worker 直接接管并读取 R2，永远不会真的访问 `100::`。

5. **上传测试文件并验收下载**

   在 Cloudflare 控制台打开 R2 存储桶 `my-releases`，上传一个任意测试文件（例如 `hello.txt`），然后直接在浏览器打开 `https://dl.example.com/hello.txt` 或在终端执行：

   ```bash
   curl -i https://dl.example.com/hello.txt
   ```

   看到 `HTTP/2 200` 和文件内容，就说明 EAVE 已经正式跑通！
{.steps}

## 方式二：本地 CLI 开发与部署 {#local-setup}

如果你习惯在本地编辑、希望跑 `npm run dev` 本地调试或执行完整单元测试（需要 **Node.js 24+**）：

```bash
git clone https://github.com/nowanti/eave.git
cd eave
npm ci
npx cf auth login          # 登录你的 Cloudflare 账号
# 编辑 routes.config.ts 后执行校验、测试与部署：
npm run check:config       # 校验 BUCKETS / ROUTES 一致性与代理回环防护
npm run typecheck          # 生成 cf Worker 类型定义并运行严格 tsc 检查
npm test                   # 运行单元测试（node --test）
npm run build              # 使用 cf build 打包
npm run deploy             # 使用 cf deploy 发布 Worker 与路由触发器
```

## 接下来做什么？ {#next-steps}

- **接入 Cloudflare 优选 IP / 优选域名**：查看手把手教程 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/)，公开下载和签名防盗链全支持。
- **开启限时防盗链（HMAC 签名）**：
  - 大流量共享缓存场景（播客、网盘、会员资源）→ `signed-cdn` + [内部源站与 WAF](/zh/docs/guides/internal-origin-waf/) + [签名 URL SDK](/zh/docs/sdk/)。
  - 敏感私有文件零公网暴露 → `private-binding` + [签名 URL SDK](/zh/docs/sdk/)。
  - 签名密钥可在 Cloudflare 控制台 → 你的 Worker → **Settings → Variables and Secrets** 直接云端添加（也可本地执行 `npx cf workers secrets put <SECRET_NAME>`）。缺少密钥时网关默认 fail-closed 返回 `500`。
- **同域名混排多个桶 / 路径 / CORS / 缓存策略**：查看 [配置参考](/zh/docs/configuration/)。

## 如何同步 EAVE 上游更新 {#upgrading}

由于用户自定义配置全部集中在 **`routes.config.ts`** 这一个文件里，升级 EAVE 核心代码时可以完全不碰你的配置：

### 方式 A：纯云端一键升级（Use this template 私有仓库默认推荐） {#upgrading-cloud}

模板仓库已内置 `.github/workflows/sync-upstream.yml`（仅手动触发，不会自动乱跑，无需任何额外 Secret）：

1. 打开你自己的私有仓库 → **Actions** → 左侧选择 **Sync Upstream EAVE** → 点击 **Run workflow**（默认同步上游 `main`，也可按需填写指定 Tag，如 `v0.1.0`）。
2. 工作流会自动拉取 `nowanti/eave` 最新核心源码（`src/`、`sdk/`、`scripts/`、`test/` 与构建配置），**绝不修改你的 `routes.config.ts`**，并针对你的配置自动跑完 `check:config`、`typecheck`、`test` 与 `build`。
3. 同步结果会推送到 `chore/sync-upstream` 分支并自动创建 Pull Request（若仓库尚未开启「允许 Actions 创建 PR」，工作流摘要页和仓库顶部都会给出**一键创建 PR** 链接）。
4. 确认检查通过后点击 **Merge pull request**，**Cloudflare Workers Builds 会自动触发部署新版上线！**
{.steps}

> [!TIP] 想让工作流每次直接自动建好 PR？
> 在你私有仓库的 **Settings → Actions → General → Workflow permissions** 勾选 **Allow GitHub Actions to create and approve pull requests** 即可（不勾选也完全不影响使用，工作流会直接给出对比链接）。

### 方式 B：公开 Fork 或本地命令行升级 {#upgrading-other}

- **如果你是通过公开 Fork 创建的仓库**：直接在 GitHub 仓库页点击 **Sync fork → Update branch**，Workers Builds 会自动触发重新部署。
- **如果你更习惯本地 Git 命令行**：

  ```bash
  git remote add upstream https://github.com/nowanti/eave.git 2>/dev/null || true
  git fetch upstream
  git checkout upstream/main -- src sdk scripts test cloudflare.config.ts package.json package-lock.json vite.config.ts tsconfig.json tsconfig.node.json
  npm ci && npm run check:config && npm test
  git commit -am "chore: sync upstream EAVE"
  git push
  ```

## 常用 NPM 脚本 {#npm-scripts}

| 脚本 | 实际命令 | 用途 |
| :--- | :--- | :--- |
| `npm run dev` | `cf dev` | 本地启动 Worker 与 Miniflare / R2 模拟环境 |
| `npm run check:config` | `node scripts/validate-config.ts` | 校验所有预设必填项、桶名映射、源站 URL 与代理回环 |
| `npm run typecheck` | `cf workers types && tsc -p tsconfig.json && tsc -p tsconfig.node.json` | 生成 Worker 运行时类型并同时检查 Worker 与 Node 脚本 |
| `npm test` | `node --test test/*.test.ts` | 运行完整单元测试套件（验签、请求头、路由、Binding/CDN 后端） |
| `npm run build` | `cf build` | 构建生产环境 Worker 产物 |
| `npm run deploy` | `cf deploy` | 将 Worker、R2 绑定与路由触发器同步发布到 Cloudflare |

## GitHub Actions 自动校验（纯 CI） {#ci-cd}

模板自带的 `.github/workflows/ci.yml` 对你**零配置、零 Secret** 即可运行：每次向 `main` 推送或提交 Pull Request 时，自动执行 `check:config`、`typecheck`、`test` 与 `build`，在部署前为你把关配置与代码质量；实际构建与上线由 **Cloudflare Workers Builds** 自动完成。
