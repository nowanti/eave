import { WorkerEntrypoint } from "cloudflare:workers";
import { ROUTES } from "../routes.config.ts";
import { handleBindingBackend } from "./backends/binding.ts";
import { normalizeRequestPath } from "./headers.ts";
import { createGatewayHandler } from "./router.ts";
import type { CachedR2Props, GatewayEnv } from "./types.ts";

/**
 * Named entrypoint with Workers Cache enabled (configured in cloudflare.config.ts).
 * Only invoked by the outer gateway for `public-binding` routes via `ctx.exports.CachedR2({ props })`.
 * Workers Cache keys off entrypoint + ctx.props + URL path, isolating cache across domains and buckets.
 */
export class CachedR2 extends WorkerEntrypoint<GatewayEnv, CachedR2Props> {
	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		const parsed = normalizeRequestPath(url.pathname);
		if (!parsed.ok) {
			return new Response("Bad Request", { status: parsed.status });
		}
		return handleBindingBackend(request, parsed.relativePath, this.env, {
			preset: "public-binding",
			bucket: this.ctx.props.bucket,
			defaultCacheControl: this.ctx.props.defaultCacheControl,
			overrideCacheControl: this.ctx.props.overrideCacheControl,
		});
	}
}

export default {
	fetch(request: Request, env: GatewayEnv, ctx: ExecutionContext): Promise<Response> {
		const handler = createGatewayHandler(ROUTES, {
			cachedR2: (internalReq, props) =>
				ctx.exports.CachedR2({ props }).fetch(internalReq),
		});
		return handler(request, env);
	},
} satisfies ExportedHandler<GatewayEnv>;
