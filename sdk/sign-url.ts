export type SignatureMode = "exact" | "prefix";

export interface SignUrlOptions {
	host: string;
	path: string;
	secret: string;
	ttlSeconds?: number;
	expiresAt?: number;
	downloadName?: string;
	scopePrefix?: string;
	protocol?: "https" | "http";
}

export interface CanonicalPayloadParams {
	host: string;
	target: string;
	exp: number;
	dl?: string;
	mode: SignatureMode;
}

const encoder = new TextEncoder();

export function normalizeTargetPath(path: string): string {
	return path.startsWith("/") ? path : `/${path}`;
}

export function buildCanonicalPayload(params: CanonicalPayloadParams): string {
	return [
		params.host.toLowerCase(),
		params.target,
		String(params.exp),
		params.dl ?? "",
		params.mode,
	].join("\n");
}

export function encodeBase64Url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]+$/.test(value)) {
		return null;
	}
	const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
	try {
		const binary = atob(padded);
		const bytes = new Uint8Array(new ArrayBuffer(binary.length));
		for (let i = 0; i < binary.length; i += 1) {
			bytes[i] = binary.charCodeAt(i);
		}
		return bytes;
	} catch {
		return null;
	}
}

export async function importHmacKey(secret: string): Promise<CryptoKey> {
	return crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign", "verify"],
	);
}

/**
 * Generate a stateless HMAC-SHA256 signed download URL compatible with eave.
 * Works across Cloudflare Workers, Node.js, Bun, and Deno with zero dependencies.
 */
export async function signUrl(options: SignUrlOptions): Promise<string> {
	const exp =
		options.expiresAt ??
		Math.floor(Date.now() / 1000) + (options.ttlSeconds ?? 3600);
	if (!Number.isInteger(exp) || exp <= 0) {
		throw new Error("Expiration timestamp must be a positive integer");
	}

	const normalizedPath = normalizeTargetPath(options.path);
	const mode: SignatureMode = options.scopePrefix ? "prefix" : "exact";
	const target = options.scopePrefix
		? normalizeTargetPath(options.scopePrefix)
		: normalizedPath;

	const payload = buildCanonicalPayload({
		host: options.host,
		target,
		exp,
		dl: options.downloadName,
		mode,
	});

	const key = await importHmacKey(options.secret);
	const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));

	const url = new URL(`${options.protocol ?? "https"}://${options.host}${normalizedPath}`);
	url.searchParams.set("exp", String(exp));
	if (options.scopePrefix) {
		url.searchParams.set("scope", target);
	}
	if (options.downloadName) {
		url.searchParams.set("dl", options.downloadName);
	}
	url.searchParams.set("sig", encodeBase64Url(new Uint8Array(signature)));
	return url.toString();
}
