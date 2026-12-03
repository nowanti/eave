import type { RouteConfig } from "./src/types.ts";

/**
 * R2 buckets bound to this Worker.
 * Keys become Worker env binding names; values are Cloudflare R2 bucket names.
 */
export const BUCKETS = {
	RELEASES: "my-releases",
	// ASSETS: "my-assets",
	// PRIVATE_FILES: "private-files",
} as const;

export type BucketBindingKey = keyof typeof BUCKETS;

/**
 * Declarative host & path routing table (single source of truth).
 *
 * Presets:
 * - "public-binding":  R2 Binding via CachedR2 Workers Cache (no extra origin domain needed; multi-domain isolated via ctx.props)
 * - "public-cdn":      Proxy to internal HTTPS origin / R2 Custom Domain
 * - "signed-cdn":      Verify HMAC (?exp&sig), strip query params, proxy with WAF secret header to R2 Custom Domain
 * - "private-binding": Verify HMAC (?exp&sig), stream directly from R2 Binding with Cache-Control: private, no-store
 */
export const ROUTES = {
	"dl.example.com": {
		preset: "public-binding",
		bucket: "RELEASES",
		routeZone: "saas.example",
	},

	// Example: public asset bucket via R2 Binding + CachedR2
	// "assets.example.com": {
	// 	preset: "public-binding",
	// 	bucket: "ASSETS",
	// 	routeZone: "saas.example",
	// },

	// Example: podcast audio with timed HMAC links + shared native CDN range cache, public covers
	// "podcast.example.com": {
	// 	preset: "signed-cdn",
	// 	origin: "https://r2-podcast.saas.example",
	// 	secret: "PODCAST_SIGN_KEY",
	// 	routeZone: "saas.example",
	// 	// Optional: narrow Worker triggers so /covers/* bypasses EAVE (e.g. via Cloud Connector)
	// 	// routePatterns: ["podcast.example.com/episodes/*"],
	// 	paths: {
	// 		"/covers/": { preset: "public-cdn" },
	// 	},
	// },

	// Example: private bucket with no public domain exposure
	// "private.example.com": {
	// 	preset: "private-binding",
	// 	bucket: "PRIVATE_FILES",
	// 	secret: "PRIVATE_SIGN_KEY",
	// 	routeZone: "saas.example",
	// },
} satisfies Record<string, RouteConfig<BucketBindingKey>>;
