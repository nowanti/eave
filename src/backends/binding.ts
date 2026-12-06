import type { AuthSuccess } from "../auth.ts";
import { applyCacheAndDisposition, applyCorsHeaders } from "../headers.ts";
import type { GatewayEnv, RouteRule } from "../types.ts";

type ParsedRange =
	| { kind: "none" }
	| { kind: "valid"; offset: number; length: number }
	| { kind: "unsatisfiable" };

/**
 * Parse a single RFC 9110 byte range specifier against a known object size.
 * Multi-range headers fall back to "none" (serve full 200) per standard R2/CDN practice.
 */
export function parseSingleRange(rangeHeader: string | null, size: number): ParsedRange {
	if (!rangeHeader) {
		return { kind: "none" };
	}

	const trimmed = rangeHeader.trim();
	if (!trimmed.toLowerCase().startsWith("bytes=")) {
		return { kind: "none" };
	}

	const spec = trimmed.slice(6).trim();
	if (!spec || spec.includes(",")) {
		return { kind: "none" };
	}

	const match = /^(\d*)-(\d*)$/.exec(spec);
	if (!match) {
		return { kind: "unsatisfiable" };
	}

	const [, startRaw, endRaw] = match;
	if (!startRaw && !endRaw) {
		return { kind: "unsatisfiable" };
	}

	if (size <= 0) {
		return { kind: "unsatisfiable" };
	}

	if (!startRaw) {
		const suffixLength = Number(endRaw);
		if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
			return { kind: "unsatisfiable" };
		}
		const length = Math.min(suffixLength, size);
		return { kind: "valid", offset: size - length, length };
	}

	const start = Number(startRaw);
	if (!Number.isSafeInteger(start) || start >= size) {
		return { kind: "unsatisfiable" };
	}

	if (!endRaw) {
		return { kind: "valid", offset: start, length: size - start };
	}

	const end = Number(endRaw);
	if (!Number.isSafeInteger(end) || end < start) {
		return { kind: "unsatisfiable" };
	}

	const clampedEnd = Math.min(end, size - 1);
	return { kind: "valid", offset: start, length: clampedEnd - start + 1 };
}

function buildObjectHeaders(
	object: R2Object,
	rule: RouteRule,
	status: number,
	auth?: AuthSuccess,
): Headers {
	const headers = new Headers();
	object.writeHttpMetadata(headers);
	headers.set("ETag", object.httpEtag);
	headers.set("Accept-Ranges", "bytes");
	headers.set("Last-Modified", object.uploaded.toUTCString());
	applyCacheAndDisposition(headers, rule, { status, auth });
	return headers;
}

function buildErrorHeaders(
	rule: RouteRule,
	extra?: Record<string, string>,
): Headers {
	const headers = new Headers(extra);
	headers.set("Cache-Control", "no-store");
	applyCorsHeaders(headers, rule.cors);
	return headers;
}

function hasR2Body(object: R2Object | R2ObjectBody): object is R2ObjectBody {
	return "body" in object && object.body !== undefined;
}

function matchesIfMatch(header: string | null, httpEtag: string): boolean {
	if (!header) {
		return true;
	}
	const tags = header.split(",").map((v) => v.trim());
	if (tags.includes("*")) {
		return true;
	}
	if (httpEtag.startsWith("W/")) {
		return false;
	}
	return tags.some((tag) => !tag.startsWith("W/") && tag === httpEtag);
}

function matchesIfNoneMatch(header: string | null, httpEtag: string): boolean {
	if (!header) {
		return false;
	}
	const normalizedTarget = httpEtag.replace(/^W\//, "");
	return header
		.split(",")
		.map((v) => v.trim())
		.some(
			(tag) =>
				tag === "*" ||
				tag === httpEtag ||
				tag.replace(/^W\//, "") === normalizedTarget,
		);
}

function matchesIfRange(header: string | null, object: R2Object): boolean {
	if (!header) {
		return true;
	}
	const trimmed = header.trim();
	if (trimmed.startsWith('"') || trimmed.startsWith('W/"')) {
		return trimmed === object.httpEtag;
	}
	const since = Date.parse(trimmed);
	if (Number.isNaN(since)) {
		return false;
	}
	return Math.floor(object.uploaded.getTime() / 1000) <= Math.floor(since / 1000);
}

export async function handleBindingBackend(
	request: Request,
	key: string,
	env: GatewayEnv,
	rule: RouteRule,
	auth?: AuthSuccess,
): Promise<Response> {
	if (!rule.bucket) {
		return new Response("Gateway misconfiguration: missing bucket", { status: 500 });
	}

	const bucket = env[rule.bucket];
	if (!bucket || typeof bucket === "string") {
		return new Response(`Gateway misconfiguration: missing R2 binding ${rule.bucket}`, {
			status: 500,
		});
	}

	if (!key) {
		return new Response("Not Found", { status: 404 });
	}

	if (request.method === "HEAD") {
		const headObj = await bucket.head(key);
		if (!headObj) {
			return new Response("Not Found", { status: 404 });
		}
		if (matchesIfNoneMatch(request.headers.get("if-none-match"), headObj.httpEtag)) {
			const headers = buildObjectHeaders(headObj, rule, 304, auth);
			headers.set("Content-Length", String(headObj.size));
			return new Response(null, { status: 304, headers });
		}
		const headers = buildObjectHeaders(headObj, rule, 200, auth);
		headers.set("Content-Length", String(headObj.size));
		return new Response(null, { status: 200, headers });
	}

	const rangeHeader = request.headers.get("range");
	if (rangeHeader) {
		const headObj = await bucket.head(key);
		if (!headObj) {
			return new Response("Not Found", { status: 404 });
		}

		// RFC 9110 §13.2.2: evaluate If-Match (412) and If-None-Match (304) before Range.
		if (!matchesIfMatch(request.headers.get("if-match"), headObj.httpEtag)) {
			return new Response(null, {
				status: 412,
				headers: buildErrorHeaders(rule),
			});
		}

		if (matchesIfNoneMatch(request.headers.get("if-none-match"), headObj.httpEtag)) {
			const headers = buildObjectHeaders(headObj, rule, 304, auth);
			return new Response(null, { status: 304, headers });
		}

		if (matchesIfRange(request.headers.get("if-range"), headObj)) {
			const parsed = parseSingleRange(rangeHeader, headObj.size);
			if (parsed.kind === "unsatisfiable") {
				return new Response("Range Not Satisfiable", {
					status: 416,
					headers: buildErrorHeaders(rule, {
						"Content-Range": `bytes */${headObj.size}`,
					}),
				});
			}

			if (parsed.kind === "valid") {
				const ranged = await bucket.get(key, {
					range: { offset: parsed.offset, length: parsed.length },
				});
				if (!ranged || !hasR2Body(ranged)) {
					return new Response("Not Found", { status: 404 });
				}
				const headers = buildObjectHeaders(ranged, rule, 206, auth);
				headers.set(
					"Content-Range",
					`bytes ${parsed.offset}-${parsed.offset + parsed.length - 1}/${ranged.size}`,
				);
				headers.set("Content-Length", String(parsed.length));
				return new Response(ranged.body, { status: 206, headers });
			}
		}
	}

	const object = await bucket.get(key, { onlyIf: request.headers });
	if (!object) {
		return new Response("Not Found", { status: 404 });
	}

	if (!hasR2Body(object)) {
		const isPreconditionFailed =
			request.headers.has("if-match") || request.headers.has("if-unmodified-since");
		if (isPreconditionFailed) {
			return new Response(null, { status: 412, headers: buildErrorHeaders(rule) });
		}
		const headers = buildObjectHeaders(object, rule, 304, auth);
		return new Response(null, { status: 304, headers });
	}

	const headers = buildObjectHeaders(object, rule, 200, auth);
	headers.set("Content-Length", String(object.size));
	return new Response(object.body, { status: 200, headers });
}
