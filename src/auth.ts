import {
	buildCanonicalPayload,
	decodeBase64Url,
	importHmacKey,
	type SignatureMode,
} from "../sdk/sign-url.ts";
import { matchesPathPrefix } from "./headers.ts";

export interface AuthSuccess {
	ok: true;
	exp: number;
	remainingSeconds: number;
	dl?: string;
}

export interface AuthFailure {
	ok: false;
	status: 403;
	reason: string;
}

export type AuthResult = AuthSuccess | AuthFailure;

const encoder = new TextEncoder();

export function sanitizeDownloadFilename(name: string): string {
	const cleaned = name
		.replace(/[\r\n\0/\\]/g, "_")
		.replace(/"/g, "'")
		.trim();
	return cleaned || "download";
}

export async function verifySignedRequest(
	url: URL,
	secret: string,
	nowSec = Math.floor(Date.now() / 1000),
	preDecodedPathname?: string,
): Promise<AuthResult> {
	const expRaw = url.searchParams.get("exp");
	const sigRaw = url.searchParams.get("sig");
	const dl = url.searchParams.get("dl") ?? undefined;
	const scope = url.searchParams.get("scope") ?? undefined;

	if (!expRaw || !sigRaw || !/^\d+$/.test(expRaw)) {
		return { ok: false, status: 403, reason: "Missing or invalid signature parameters" };
	}

	const exp = Number(expRaw);
	if (!Number.isSafeInteger(exp) || exp <= 0) {
		return { ok: false, status: 403, reason: "Invalid expiration timestamp" };
	}

	if (nowSec > exp) {
		return { ok: false, status: 403, reason: "Signed URL expired" };
	}

	let decodedPathname: string;
	if (preDecodedPathname !== undefined) {
		decodedPathname = preDecodedPathname;
	} else {
		try {
			decodedPathname = decodeURIComponent(url.pathname);
		} catch {
			return { ok: false, status: 403, reason: "Invalid URL encoding" };
		}
	}

	let mode: SignatureMode = "exact";
	let target = decodedPathname;
	if (scope !== undefined) {
		if (!scope.startsWith("/") || !matchesPathPrefix(decodedPathname, scope)) {
			return { ok: false, status: 403, reason: "Path outside signed scope" };
		}
		mode = "prefix";
		target = scope;
	}

	const sigBytes = decodeBase64Url(sigRaw);
	if (!sigBytes) {
		return { ok: false, status: 403, reason: "Malformed signature" };
	}

	const payload = buildCanonicalPayload({
		host: url.hostname,
		target,
		exp,
		dl,
		mode,
	});

	const key = await importHmacKey(secret);
	const valid = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payload));
	if (!valid) {
		return { ok: false, status: 403, reason: "Signature verification failed" };
	}

	return {
		ok: true,
		exp,
		remainingSeconds: Math.max(0, exp - nowSec),
		dl,
	};
}
