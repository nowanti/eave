---
title: Quickstart
linkTitle: Quickstart
description: Zero-local-setup 5-minute cloud deployment via GitHub Template + Cloudflare Workers Builds (auto-deploy on push), plus local CLI workflow and upstream upgrade instructions.
weight: 20
---

This guide takes you end-to-end through the simplest working setup: **serving files from one Cloudflare R2 bucket on your own domain (e.g. `dl.example.com`) with automatic deploys whenever you edit your config.**

> [!NOTE] What kind of project is EAVE?
> EAVE is a **self-hosted GitHub template repository** (not a hosted SaaS and not an npm library you install into another app). Click **Use this template** to create your own private repository, edit `routes.config.ts` in the GitHub web editor, and connect Cloudflare Workers Builds — **no local Node.js or CLI installation required**.

## Prerequisites {#prerequisites}

- A **GitHub account**
- A **Cloudflare account** with **R2** enabled and at least one bucket (`my-releases` below)
- A domain managed on Cloudflare (`example.com` below)

> [!TIP] Planning to use Preferred IPs / Preferred CNAMEs?
> Complete steps 1–3 below to connect your repository to Workers Builds, then jump straight to the [Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/) — the only difference is setting `routeZone` to your SaaS zone and pointing your customer domain's DNS via gray cloud to your preferred target.

## Option 1: Cloud-Only Setup (Recommended — Zero Local Tools, Auto-Deploy on Push) {#cloud-setup}

1. **Create your own repository from the EAVE template**

   Open the [EAVE GitHub repository](https://github.com/nowanti/eave) and click **Use this template → Create a new repository**:
   - Choose **Private** so your hostnames, bucket names, and internal origins stay private.
   - *(If you prefer GitHub's built-in **Sync fork** button and do not mind a public repo, you can click **Fork** instead.)*

2. **Edit `routes.config.ts` directly in the GitHub web editor**

   Open `routes.config.ts` in your new repository, click the pencil icon (**Edit**), replace the bucket name, hostname, and `routeZone` with your own values, and click **Commit changes** to `main`:

   ```ts {title="routes.config.ts"}
   import type { RouteConfig } from "./src/types.ts";

   export const BUCKETS = {
     // Left: binding key used in code; Right: real R2 bucket name in Cloudflare
     RELEASES: "my-releases",
   } as const;

   export type BucketBindingKey = keyof typeof BUCKETS;

   export const ROUTES = {
     // Public hostname for downloads
     "dl.example.com": {
       preset: "public-binding", // Easiest public mode; no extra origin domain needed
       bucket: "RELEASES",       // Matches the key in BUCKETS above
       routeZone: "example.com", // Cloudflare zone for this host (use your SaaS zone for preferred IPs)
     },
   } satisfies Record<string, RouteConfig<BucketBindingKey>>;
   ```

3. **Connect Cloudflare Workers Builds (auto-deploy on push)**

   In the Cloudflare Dashboard go to **Workers & Pages → Create → Continue with Git**:
   1. Select your newly created repository (Workers Builds preinstalls **Node.js 24** by default).
   2. Configure the build commands:
      - **Build command**: `npm run check:config && npm run build`
      - **Deploy command**: `npm run deploy`
   3. *(Important — API Token permissions)*: To let `routeZone` automatically sync Worker Routes, select or create a custom API token in Workers Builds settings with **Workers Scripts (Edit)**, **Workers R2 Storage (Read)**, **Workers Routes (Edit)**, and **Zone (Read)** (or add the route `dl.example.com/* → eave` once manually under `example.com` → **Workers Routes**).
   4. Click **Save and Deploy** and wait for the initial deployment to succeed.

   > From now on, **every time you edit `routes.config.ts` on GitHub and commit to `main`, Cloudflare automatically validates, builds, and deploys your updated gateway.**

4. **Add a proxied (orange-cloud) placeholder DNS record for `dl.example.com`**

   Cloudflare Worker Routes only run on requests proxied through Cloudflare. Open **`example.com` → DNS → Records** and add:

   - **Type**: `AAAA`
   - **Name**: `dl`
   - **IPv6 address**: `100::`
   - **Proxy status**: **Proxied (orange cloud ON)**

   > Because the Worker route intercepts `dl.example.com/*`, requests are served directly from R2 by EAVE and never reach `100::`.

5. **Upload a test file and verify the download**

   Upload any test file (such as `hello.txt`) to your `my-releases` bucket in the R2 Dashboard, then open `https://dl.example.com/hello.txt` in your browser or run:

   ```bash
   curl -i https://dl.example.com/hello.txt
   ```

   An `HTTP/2 200` response with your file content confirms EAVE is live!
{.steps}

## Option 2: Local CLI Workflow {#local-setup}

If you prefer editing locally, running `npm run dev` with Miniflare, or running the unit test suite locally (**Node.js 24+** required):

```bash
git clone https://github.com/nowanti/eave.git
cd eave
npm ci
npx cf auth login          # Authenticate with your Cloudflare account
# Edit routes.config.ts, then validate, test, build, and deploy:
npm run check:config       # Validate BUCKETS / ROUTES consistency and proxy-loop guards
npm run typecheck          # Generate cf Worker types & run strict tsc
npm test                   # Run unit tests (node --test)
npm run build              # Bundle with cf build (@cloudflare/vite-plugin)
npm run deploy             # Deploy Worker, R2 bindings & route triggers
```

## Next Steps {#next-steps}

- **Add Cloudflare Preferred IP / Preferred CNAME routing**: Follow the step-by-step [Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/) — supported for both public and signed modes.
- **Enable expiring signed links (HMAC anti-hotlink)**:
  - High-traffic shared downloads (podcasts, courses, member media) → `signed-cdn` + [Internal Origin & WAF](/docs/guides/internal-origin-waf/) + [Signed URL SDK](/docs/sdk/).
  - Strictly private buckets with zero public origin → `private-binding` + [Signed URL SDK](/docs/sdk/).
  - Add signing secrets directly in the Cloudflare Dashboard under your Worker's **Settings → Variables and Secrets** (or run `npx cf workers secrets put <SECRET_NAME>` locally). Missing secrets fail closed with `500`.
- **Multiple buckets, path-prefix overrides, CORS, and Cache-Control**: See the [Configuration Reference](/docs/configuration/).

## Syncing Upstream EAVE Updates {#upgrading}

Because all of your custom configuration lives exclusively in **`routes.config.ts`**, upgrading the gateway engine never touches your routes:

### Option A: One-Click Cloud Sync (Default for Private Template Repos) {#upgrading-cloud}

The template ships with `.github/workflows/sync-upstream.yml` (manual trigger only, zero extra secrets required):

1. Open your repository → **Actions** → **Sync Upstream EAVE** → **Run workflow** (defaults to upstream `main`, or enter a specific tag such as `v0.1.0`).
2. The workflow fetches the latest core files (`src/`, `sdk/`, `scripts/`, `test/`, and build configs) from `nowanti/eave` **without modifying `routes.config.ts`**, then runs `check:config`, `typecheck`, `test`, and `build` against your config.
3. Changes are pushed to `chore/sync-upstream` and opened as a Pull Request (or, if PR creation by Actions is disabled on your repo, the workflow summary provides a one-click **Compare & create PR** link).
4. Review and click **Merge pull request** — **Cloudflare Workers Builds deploys the upgraded gateway automatically.**
{.steps}

> [!TIP] Want the workflow to open PRs automatically?
> Enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests** in your repo (optional — the workflow still succeeds and prints a one-click compare link if disabled).

### Option B: Public Fork or Local CLI Upgrade {#upgrading-other}

- **Public Fork**: Click **Sync fork → Update branch** in GitHub — Workers Builds deploys the upgrade automatically.
- **Local Git CLI**:

  ```bash
  git remote add upstream https://github.com/nowanti/eave.git 2>/dev/null || true
  git fetch upstream
  git checkout upstream/main -- src sdk scripts test cloudflare.config.ts package.json package-lock.json vite.config.ts tsconfig.json tsconfig.node.json
  npm ci && npm run check:config && npm test
  git commit -am "chore: sync upstream EAVE"
  git push
  ```

## Available NPM Scripts {#npm-scripts}

| Script | Underlying Command | Purpose |
| :--- | :--- | :--- |
| `npm run dev` | `cf dev` | Run the Worker locally with Miniflare / local R2 simulation |
| `npm run check:config` | `node scripts/validate-config.ts` | Verify every route preset, bucket key, origin URL, and loop guard |
| `npm run typecheck` | `cf workers types && tsc -p tsconfig.json && tsc -p tsconfig.node.json` | Regenerate Worker runtime types and typecheck both Worker and Node scripts |
| `npm test` | `node --test test/*.test.ts` | Run the full unit test suite (auth, headers, routing, binding/CDN backends) |
| `npm run build` | `cf build` | Produce the production Worker bundle |
| `npm run deploy` | `cf deploy` | Publish the Worker, R2 bindings, and route triggers to Cloudflare |

## GitHub Actions CI {#ci-cd}

The bundled `.github/workflows/ci.yml` works out of the box with **zero GitHub Secrets**: on every push to `main` and pull request, it runs `check:config`, `typecheck`, `test`, and `build` automatically, while **Cloudflare Workers Builds** handles continuous deployment.
