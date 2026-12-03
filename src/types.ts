export type RoutePreset =
	| "public-binding"
	| "public-cdn"
	| "signed-cdn"
	| "private-binding";

export function isSignedPreset(preset: RoutePreset): boolean {
	return preset === "signed-cdn" || preset === "private-binding";
}

export function isBindingPreset(preset: RoutePreset): boolean {
	return preset === "public-binding" || preset === "private-binding";
}

export interface CorsConfig {
	allowOrigin: string;
	allowMethods?: string[];
	maxAge?: number;
}

export interface RouteRule<TBucket extends string = string> {
	/** Gateway behavior preset combining auth and backend strategy. */
	preset: RoutePreset;
	/** R2 binding key declared in BUCKETS (for *-binding presets). */
	bucket?: TBucket;
	/** Internal HTTPS origin URL (for *-cdn presets). */
	origin?: string;
	/** Worker Secret env var name used for HMAC verification (for signed-cdn / private-binding). */
	secret?: string;
	/** Worker Secret env var name injected to lock down CDN origins. Defaults to GATEWAY_ORIGIN_SECRET. */
	originSecretEnv?: string;
	/** Header name carrying the CDN origin secret. Defaults to X-R2-Gateway-Secret. */
	originSecretHeader?: string;
	/** Optional path prefix prepended to the R2 object key or upstream path. */
	keyPrefix?: string;
	/** Fallback Cache-Control header when R2 object or upstream response has none. */
	defaultCacheControl?: string;
	/** Explicit Cache-Control override for public presets. Unset by default so R2 object metadata is preserved. */
	overrideCacheControl?: string;
	/** Cache-Control policy for signed/private presets: "private, no-store" (default) or "private-remaining". */
	signedCacheControl?: "private, no-store" | "private-remaining";
	/** Optional CORS response headers. */
	cors?: CorsConfig;
}

export interface RouteConfig<TBucket extends string = string> extends RouteRule<TBucket> {
	/** Cloudflare Zone for automatic Worker route trigger binding (e.g. "saas.example"). */
	routeZone?: string;
	/**
	 * Optional Worker route patterns registered on routeZone.
	 * Defaults to [`${host}/*`]. Narrow this (e.g. [`${host}/private/*`]) to let
	 * public paths on the same hostname bypass the Worker and hit CDN/Cloud Connector directly.
	 */
	routePatterns?: string[];
	/** Optional per-path-prefix rule overrides (longest prefix wins). */
	paths?: Record<string, Partial<RouteRule<TBucket>>>;
}

export interface CachedR2Props {
	bucket: string;
	defaultCacheControl?: string;
	overrideCacheControl?: string;
}

export type GatewayEnv = Record<string, R2Bucket | string | undefined>;
