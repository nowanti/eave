---
title: Origin & Routing Guides
linkTitle: Origin & Routing
description: Step-by-step Cloudflare for SaaS preferred-IP routing, zero-Worker Cloud Connector downloads, WAF-locked internal R2 origins, and CachedR2 Workers Cache behavior.
weight: 40
---

EAVE runs standalone on any Cloudflare zone, and pairs seamlessly with **Cloudflare for SaaS (Preferred IPs / CNAMEs)**, **Cloud Connector (zero-Worker public bypass)**, and **WAF Custom Rules** for production R2 delivery:

- Pair EAVE (all 4 presets) with **Preferred IPs / Preferred CNAMEs** → start with the **[Preferred IP Guide (Cloudflare for SaaS)](/docs/guides/preferred-ip-saas/)**.
- Serve hot public downloads over preferred IPs with **0 Worker invocations** → see **[Zero-Worker SaaS Routing](/docs/guides/zero-worker-saas/)**.
- Lock down internal R2 origins for `public-cdn` / `signed-cdn` → see **[Internal Origin & WAF](/docs/guides/internal-origin-waf/)**.
- Deep-dive into `public-binding` (`CachedR2`) cache isolation, billing, and Range handling → see **[Binding & CachedR2](/docs/guides/binding-and-cache/)**.
