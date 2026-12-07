---
title: 文档
linkTitle: 文档
description: EAVE 完整手册：5 分钟快速上手、Cloudflare for SaaS 优选 IP 接入、架构与模式选型、声明式配置参考、HMAC 防盗链 SDK 与安全运维。
weight: 10
outputs: [HTML, print, RSS, markdown, LLMSFULL]
---

**EAVE**（*Edge Access & Verified Egress*）是一个**自托管、配置即代码**的 Cloudflare R2 边缘下载网关模板仓库（基于官方 Cloudflare CLI `cf` 与 TypeScript 构建）。

在 GitHub 一键 **Use this template** 创建私有仓库、网页编辑 `routes.config.ts` 并关联 Cloudflare Workers Builds，无需本地环境即可用单个 Worker 统一管理多域名、公开下载、限时防盗链签名与私有文件分发，并支持普通域名直连或 **Cloudflare for SaaS 优选 IP**，每次 push 自动更新。

## 按你的目标开始阅读 {#reading-path}

- **第一次使用 EAVE**：直接看 [快速开始](/zh/docs/quickstart/)——零本地环境，从模板建仓、关联 Cloudflare Workers Builds、配 DNS 到浏览器下载第一个 R2 文件，5 分钟跑通。
- **想配合优选 IP / 优选域名加速**：看 [优选 IP 接入指南（Cloudflare for SaaS）](/zh/docs/guides/preferred-ip-saas/)——无论公开分发还是签名防盗链，都可以走优选线路。
- **不确定该选哪种模式 / 要不要绕过 Worker**：看 [概览与选型](/zh/docs/overview/)，按业务场景对号入座。
- **要给播客、网盘或付费资源做限时防盗链**：先配 [内部源站与 WAF](/zh/docs/guides/internal-origin-waf/)，再用 [签名 URL SDK](/zh/docs/sdk/) 在后端签发链接。

> [!TIP] 正在使用 AI 编程 Agent 阅读？
> 本站每个页面旁都自动发布纯净的 Markdown 版本（`index.md`）。可从 [`/zh/llms.txt`](/zh/llms.txt) 获取站点地图、通过 [`/zh/docs/llms-full.txt`](/zh/docs/llms-full.txt) 单文件读取整册中文文档、通过 [`/zh/navigation.json`](/zh/navigation.json) 解析结构化目录，或直接将 [`/skill.zh.md`](/skill.zh.md) 交给 Agent 使用。
