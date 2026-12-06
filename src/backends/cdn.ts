import type { AuthSuccess } from "../auth.ts";
import {
	applyCacheAndDisposition,
	applyCorsHeaders,
	encodeKeyPath,
} from "../headers.ts";
import type { GatewayEnv, RouteRule } from "../types.ts";

const FORWARDED_REQUEST_HEADERS = [
	"range",
	"if-range",
	"if-none-match",
	"if-modified-since",
	"if-match",
	"if-unmodified-since",
	"accept-encoding",
] as const;

export async function handleCdnBackend(
	request: Request,
	requestHostname: string,
	key: string,
	env: GatewayEnv,
	rule: RouteRule,
	auth?: AuthSuccess,
	fetchImpl: typeof fetch = fetch,
): Promise<Response> {
	if (!rule.origin) {
		return new Response("Gateway misconfiguration: missing origin", { status: 500 });
	}

	if (!key) {
		return new Response("Not Found", { status: 404 });
	}

	let upstreamUrl: URL;
	try {
		upstreamUrl = new URL(rule.origin);
	} catch {
		return new Response("Gateway misconfiguration: invalid origin URL", { status: 500 });
	}

	if (upstreamUrl.hostname.toLowerCase() === requestHostname.toLowerCase()) {
		return new Response("Loop Detected", { status: 508 });
	}

	const basePath = upstreamUrl.pathname.replace(/\/+$/g, "");
	upstreamUrl.pathname = `${basePath}/${encodeKeyPath(key)}`;
	// Strip all query parameters (including ?exp&sig&dl&scope) so every signed URL
	// hits the exact same upstream CDN cache object and byte-range cache.
	upstreamUrl.search = "";

	const upstreamHeaders = new Headers();
	for (const name of FORWARDED_REQUEST_HEADERS) {
		const value = request.headers.get(name);
		if (value !== null) {
			upstreamHeaders.set(name, value);
		}
	}

	const originSecretEnv = rule.originSecretEnv ?? "GATEWAY_ORIGIN_SECRET";
	const originSecret = env[originSecretEnv];
	if (typeof originSecret === "string" && originSecret.length > 0) {
		upstreamHeaders.set(
			rule.originSecretHeader ?? "X-R2-Gateway-Secret",
			originSecret,
		);
	} else if (rule.preset === "signed-cdn") {
		return new Response(
			`Gateway misconfiguration: origin secret ${originSecretEnv} not provisioned`,
			{ status: 500 },
		);
	}

	const upstreamResp = await fetchImpl(upstreamUrl.toString(), {
		method: request.method,
		headers: upstreamHeaders,
		redirect: "manual",
	});

	if (
		upstreamResp.status >= 300 &&
		upstreamResp.status < 400 &&
		upstreamResp.status !== 304
	) {
		const headers = new Headers({ "Cache-Control": "no-store" });
		applyCorsHeaders(headers, rule.cors);
		return new Response("Bad Gateway: unexpected upstream redirect", {
			status: 502,
			headers,
		});
	}

	const respHeaders = new Headers(upstreamResp.headers);
	applyCacheAndDisposition(respHeaders, rule, {
		status: upstreamResp.status,
		auth,
	});

	return new Response(request.method === "HEAD" ? null : upstreamResp.body, {
		status: upstreamResp.status,
		statusText: upstreamResp.statusText,
		headers: respHeaders,
	});
}
