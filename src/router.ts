import type { AuthSuccess } from "./auth.ts";
import { verifySignedRequest } from "./auth.ts";
import { handleBindingBackend } from "./backends/binding.ts";
import { handleCdnBackend } from "./backends/cdn.ts";
import {
	applyCorsHeaders,
	encodeKeyPath,
	joinKeyPrefix,
	matchesPathPrefix,
	normalizeRequestPath,
} from "./headers.ts";
import {
	type CachedR2Props,
	type GatewayEnv,
	isBindingPreset,
	isSignedPreset,
	type RouteConfig,
	type RouteRule,
} from "./types.ts";

export type CachedR2Fetcher = (
	request: Request,
	props: CachedR2Props,
) => Promise<Response>;

export interface GatewayDependencies {
	fetchImpl?: typeof fetch;
	now?: () => number;
	cachedR2?: CachedR2Fetcher;
}

const CACHED_R2_FORWARDED_HEADERS = [
	"range",
	"if-range",
	"if-none-match",
	"if-modified-since",
	"if-match",
	"if-unmodified-since",
] as const;

function findHostRoute(
	routes: Record<string, RouteConfig>,
	hostname: string,
): RouteConfig | null {
	const hostLower = hostname.toLowerCase();
	const entry = Object.entries(routes).find(
		([key]) => key.toLowerCase() === hostLower,
	);
	return entry ? entry[1] : null;
}

function matchPathRule(route: RouteConfig, logicalPath: string): RouteRule {
	if (!route.paths) {
		return route;
	}

	let bestPrefix = "";
	let bestOverride: Partial<RouteRule> | undefined;
	for (const [prefix, override] of Object.entries(route.paths)) {
		if (matchesPathPrefix(logicalPath, prefix) && prefix.length > bestPrefix.length) {
			bestPrefix = prefix;
			bestOverride = override;
		}
	}

	return bestOverride ? { ...route, ...bestOverride } : route;
}

export function resolveRoute(
	routes: Record<string, RouteConfig>,
	hostname: string,
	pathname: string,
): RouteRule | null {
	const route = findHostRoute(routes, hostname);
	if (!route) {
		return null;
	}
	const parsed = normalizeRequestPath(pathname);
	if (!parsed.ok) {
		return null;
	}
	return matchPathRule(route, parsed.logicalPath);
}

export function createGatewayHandler(
	routes: Record<string, RouteConfig>,
	deps: GatewayDependencies = {},
): (request: Request, env: GatewayEnv) => Promise<Response> {
	const fetchImpl = deps.fetchImpl ?? fetch;
	const now = deps.now ?? (() => Math.floor(Date.now() / 1000));

	return async (request: Request, env: GatewayEnv): Promise<Response> => {
		const url = new URL(request.url);
		const hostRoute = findHostRoute(routes, url.hostname);
		if (!hostRoute) {
			return new Response(`Unknown host: ${url.hostname}`, { status: 404 });
		}

		const parsedPath = normalizeRequestPath(url.pathname);
		if (!parsedPath.ok) {
			return new Response("Bad Request", { status: parsedPath.status });
		}

		const rule = matchPathRule(hostRoute, parsedPath.logicalPath);

		if (request.method === "OPTIONS" && rule.cors) {
			const headers = new Headers({
				"Access-Control-Allow-Headers":
					"Range, If-Range, If-None-Match, If-Modified-Since, If-Match, If-Unmodified-Since",
			});
			applyCorsHeaders(headers, rule.cors);
			return new Response(null, { status: 204, headers });
		}

		if (request.method !== "GET" && request.method !== "HEAD") {
			const headers = new Headers({ Allow: "GET, HEAD" });
			applyCorsHeaders(headers, rule.cors);
			return new Response("Method Not Allowed", {
				status: 405,
				headers,
			});
		}

		let auth: AuthSuccess | undefined;
		if (isSignedPreset(rule.preset)) {
			if (!rule.secret) {
				return new Response("Gateway misconfiguration: missing secret config", {
					status: 500,
				});
			}
			const secretValue = env[rule.secret];
			if (typeof secretValue !== "string" || secretValue.length === 0) {
				return new Response("Gateway misconfiguration: secret not provisioned", {
					status: 500,
				});
			}

			const verified = await verifySignedRequest(
				url,
				secretValue,
				now(),
				parsedPath.decodedPathname,
			);
			if (!verified.ok) {
				const headers = new Headers({ "Cache-Control": "private, no-store" });
				applyCorsHeaders(headers, rule.cors);
				return new Response(verified.reason, {
					status: verified.status,
					headers,
				});
			}
			auth = verified;
		}

		if (!parsedPath.relativePath) {
			const headers = new Headers();
			applyCorsHeaders(headers, rule.cors);
			return new Response("Not Found", { status: 404, headers });
		}

		const key = joinKeyPrefix(parsedPath.relativePath, rule.keyPrefix);

		if (rule.preset === "public-binding" && deps.cachedR2) {
			if (!rule.bucket) {
				return new Response("Gateway misconfiguration: missing bucket", { status: 500 });
			}
			const forwardHeaders = new Headers();
			for (const name of CACHED_R2_FORWARDED_HEADERS) {
				const value = request.headers.get(name);
				if (value !== null) {
					forwardHeaders.set(name, value);
				}
			}
			// Internal canonical URL: strips query params; bucket & cache policy live in ctx.props
			// so Workers Cache isolates entries across domains, buckets, and cache policies.
			const internalReq = new Request(`https://r2.internal/${encodeKeyPath(key)}`, {
				method: request.method,
				headers: forwardHeaders,
			});
			const resp = await deps.cachedR2(internalReq, {
				bucket: rule.bucket,
				defaultCacheControl: rule.defaultCacheControl,
				overrideCacheControl: rule.overrideCacheControl,
			});
			if (!rule.cors) {
				return resp;
			}
			const headers = new Headers(resp.headers);
			applyCorsHeaders(headers, rule.cors);
			return new Response(request.method === "HEAD" ? null : resp.body, {
				status: resp.status,
				statusText: resp.statusText,
				headers,
			});
		}

		if (isBindingPreset(rule.preset)) {
			return handleBindingBackend(request, key, env, rule, auth);
		}
		return handleCdnBackend(request, url.hostname, key, env, rule, auth, fetchImpl);
	};
}
