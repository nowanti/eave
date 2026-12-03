import { bindings, defineConfig, exports, triggers } from "cf/config";
import { BUCKETS, ROUTES, type BucketBindingKey } from "./routes.config.ts";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
import type { RouteConfig } from "./src/types.ts";

const routes: Record<string, RouteConfig<BucketBindingKey>> = ROUTES;

const r2Bindings = Object.fromEntries(
	Object.entries(BUCKETS).map(([bindingKey, bucketName]) => [
		bindingKey,
		bindings.r2({ name: bucketName }),
	]),
);

const routeTriggers = Object.entries(routes)
	.filter(([, route]) => Boolean(route.routeZone))
	.flatMap(([host, route]) => {
		const patterns =
			route.routePatterns && route.routePatterns.length > 0
				? route.routePatterns
				: [`${host}/*`];
		return patterns.map((pattern) =>
			triggers.fetch({ pattern, zone: route.routeZone! }),
		);
	});

export default defineConfig({
	worker: {
		name: "eave",
		compatibilityDate: "2026-09-30",
		entrypoint,
		// Keep default export uncached for multi-domain routing and auth;
		// enable Workers Cache exclusively on the named CachedR2 entrypoint (isolated via ctx.props).
		exports: {
			CachedR2: exports.worker({
				cache: {
					enabled: true,
				},
			}),
		},
		triggers: routeTriggers,
		env: r2Bindings,
	},
});
