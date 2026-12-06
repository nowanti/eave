import type { AuthSuccess } from "./auth.ts";
import { type CorsConfig, isSignedPreset, type RouteRule } from "./types.ts";

export const DEFAULT_PUBLIC_CACHE_CONTROL = "public, max-age=300";

export type NormalizedRequestPath =
	| {
			ok: true;
			/** Raw decodeURIComponent(pathname) kept for signature compatibility. */
			decodedPathname: string;
			/** Canonical path starting with "/" (preserves trailing "/" for prefix matching). */
			logicalPath: string;
			/** Normalized relative path without leading or trailing slashes ("" for "/"). */
			relativePath: string;
	  }
	| { ok: false; status: 400 };

/**
 * Decode a URL pathname once and normalize it into canonical routing and object path forms.
 * Rejects malformed percent-encoding, null bytes, and parent directory ("..") segments.
 */
export function normalizeRequestPath(pathname: string): NormalizedRequestPath {
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return { ok: false, status: 400 };
	}

	if (decoded.includes("\0")) {
		return { ok: false, status: 400 };
	}

	const rawSegments = decoded.split("/");
	if (rawSegments.some((s) => s === "..")) {
		return { ok: false, status: 400 };
	}

	const segments = rawSegments.filter((s) => s.length > 0 && s !== ".");
	const relativePath = segments.join("/");
	const trailingSlash = segments.length > 0 && decoded.endsWith("/") ? "/" : "";
	const logicalPath = segments.length > 0 ? `/${relativePath}${trailingSlash}` : "/";

	return {
		ok: true,
		decodedPathname: decoded,
		logicalPath,
		relativePath,
	};
}

export function joinKeyPrefix(relativePath: string, keyPrefix?: string): string {
	if (!keyPrefix) {
		return relativePath;
	}
	const prefix = keyPrefix
		.split("/")
		.filter((s) => s.length > 0 && s !== "." && s !== "..")
		.join("/");
	if (!prefix) {
		return relativePath;
	}
	return relativePath ? `${prefix}/${relativePath}` : prefix;
}

/**
 * Segment-boundary prefix match. A prefix without a trailing "/" matches both
 * the exact path (e.g. "/latest.json") and any subpath under it ("/latest.json/...").
 */
export function matchesPathPrefix(path: string, prefix: string): boolean {
	if (!path.startsWith(prefix)) {
		return false;
	}
	return (
		prefix.endsWith("/") ||
		path.length === prefix.length ||
		path[prefix.length] === "/"
	);
}

export function encodeKeyPath(key: string): string {
	return key
		.split("/")
		.map((seg) => encodeURIComponent(seg))
		.join("/");
}

export function sanitizeDownloadFilename(name: string): string {
	const cleaned = name
		.replace(/[\r\n\0/\\]/g, "_")
		.replace(/"/g, "'")
		.trim();
	return cleaned || "download";
}

export function buildContentDisposition(rawName: string): string {
	const cleaned = sanitizeDownloadFilename(rawName);
	if (/^[\x20-\x7E]+$/.test(cleaned)) {
		return `attachment; filename="${cleaned}"`;
	}

	const replaced = cleaned.replace(/[^\x20-\x7E]/g, "_");
	const stem = replaced.replace(/\.[^.]+$/, "");
	let asciiFallback = replaced;
	if (!/[A-Za-z0-9]/.test(stem)) {
		const dot = replaced.lastIndexOf(".");
		const ext = dot > 0 ? replaced.slice(dot) : "";
		asciiFallback = `download${ext}`;
	}

	const encodedUtf8 = encodeURIComponent(cleaned).replace(
		/[!'()*]/g,
		(ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
	);
	return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`;
}

export function applyCorsHeaders(headers: Headers, cors?: CorsConfig): void {
	if (!cors) {
		return;
	}
	headers.set("Access-Control-Allow-Origin", cors.allowOrigin);
	headers.set(
		"Access-Control-Allow-Methods",
		(cors.allowMethods ?? ["GET", "HEAD", "OPTIONS"]).join(", "),
	);
	headers.set(
		"Access-Control-Expose-Headers",
		"Accept-Ranges, Content-Range, ETag, Content-Disposition",
	);
	if (cors.maxAge !== undefined) {
		headers.set("Access-Control-Max-Age", String(cors.maxAge));
	}
}

export function applyCacheAndDisposition(
	headers: Headers,
	rule: RouteRule,
	options: { status: number; auth?: AuthSuccess },
): void {
	const { status, auth } = options;
	const isOk = status >= 200 && status < 300;
	const isNotModified = status === 304;

	if (isSignedPreset(rule.preset)) {
		if ((isOk || isNotModified) && rule.signedCacheControl === "private-remaining" && auth) {
			headers.set("Cache-Control", `private, max-age=${auth.remainingSeconds}`);
		} else {
			headers.set("Cache-Control", "private, no-store");
		}
	} else if (isOk) {
		if (rule.overrideCacheControl) {
			headers.set("Cache-Control", rule.overrideCacheControl);
		} else if (!headers.has("cache-control")) {
			headers.set(
				"Cache-Control",
				rule.defaultCacheControl ?? DEFAULT_PUBLIC_CACHE_CONTROL,
			);
		}
	} else if (isNotModified && rule.overrideCacheControl) {
		headers.set("Cache-Control", rule.overrideCacheControl);
	}

	if (isOk && auth?.dl) {
		headers.set("Content-Disposition", buildContentDisposition(auth.dl));
	}
}
