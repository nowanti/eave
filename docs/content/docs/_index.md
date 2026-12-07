---
title: Documentation
linkTitle: Docs
description: Complete manual for EAVE — 5-minute Quickstart, Cloudflare for SaaS preferred-IP routing, mode selection, declarative configuration, HMAC signing SDK, and operations.
weight: 10
outputs: [HTML, print, RSS, markdown, LLMSFULL]
---

**EAVE** (*Edge Access & Verified Egress*) is a **self-hosted, config-as-code** Cloudflare R2 edge download gateway template built with the official Cloudflare CLI (`cf`) and TypeScript.

Click **Use this template** on GitHub to create a private repo, edit `routes.config.ts` right in your browser, and connect Cloudflare Workers Builds — zero local setup required. Deploy a single Worker to handle public downloads, expiring HMAC signed links, strictly private buckets, and **Cloudflare for SaaS preferred IPs**, with automatic deploys on push.

## Where to Start {#reading-path}

- **New to EAVE**: Start with the [Quickstart](/docs/quickstart/) — zero-local cloud setup from template repo, Workers Builds, and DNS to downloading your first file from R2 in 5 minutes.
- **Want to use Preferred IPs / Preferred CNAMEs**: Follow the [Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/) — works for both zero-Worker public downloads and all four EAVE gateway modes.
- **Not sure which mode to pick**: Check [Overview & Presets](/docs/overview/) to match your use case to the lowest-cost setup.
- **Need expiring anti-hotlink downloads**: Lock your origin with [Internal Origin & WAF](/docs/guides/internal-origin-waf/) and generate links with the [Signed URL SDK](/docs/sdk/).

> [!TIP] Reading with an AI coding agent?
> Every page on this site publishes a clean Markdown sibling (`index.md`). Start from [`/llms.txt`](/llms.txt), load the entire manual in one file from [`/docs/llms-full.txt`](/docs/llms-full.txt), inspect the tree at [`/navigation.json`](/navigation.json), or hand [`/skill.md`](/skill.md) directly to your agent.
