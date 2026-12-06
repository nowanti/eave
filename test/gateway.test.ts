import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { signUrl } from "../sdk/sign-url.ts";
import { verifySignedRequest } from "../src/auth.ts";
import { handleBindingBackend } from "../src/backends/binding.ts";
import { normalizeRequestPath } from "../src/headers.ts";
import { createGatewayHandler, resolveRoute } from "../src/router.ts";
import type { CachedR2Props, GatewayEnv, RouteConfig } from "../src/types.ts";

interface StoredObject {
	body: Uint8Array;
	httpMetadata?: R2HTTPMetadata;
	httpEtag: string;
	uploaded: Date;
}

function createMockBucket(initial: Record<string, StoredObject>): R2Bucket {
	const store = new Map(Object.entries(initial));

	const makeMeta = (key: string, entry: StoredObject): R2Object =>
		({
			key,
			version: "v1",
			size: entry.body.byteLength,
			etag: entry.httpEtag.replaceAll('"', ""),
			httpEtag: entry.httpEtag,
			checksums: { toJSON: () => ({}) },
			uploaded: entry.uploaded,
			httpMetadata: entry.httpMetadata ?? {},
			customMetadata: {},
			storageClass: "Standard",
			writeHttpMetadata(headers: Headers) {
				if (entry.httpMetadata?.contentType) {
					headers.set("content-type", entry.httpMetadata.contentType);
				}
				if (entry.httpMetadata?.cacheControl) {
					headers.set("cache-control", entry.httpMetadata.cacheControl);
				}
				if (entry.httpMetadata?.contentDisposition) {
					headers.set(
						"content-disposition",
						entry.httpMetadata.contentDisposition,
					);
				}
			},
		}) as unknown as R2Object;

	return {
		async head(key: string) {
			const entry = store.get(key);
			return entry ? makeMeta(key, entry) : null;
		},
		async get(key: string, options?: R2GetOptions) {
			const entry = store.get(key);
			if (!entry) {
				return null;
			}
			const meta = makeMeta(key, entry);

			if (options?.onlyIf && options.onlyIf instanceof Headers) {
				const inm = options.onlyIf.get("if-none-match");
				if (inm && inm === entry.httpEtag) {
					return meta;
				}
			}

			let slice = entry.body;
			if (
				options?.range &&
				typeof options.range === "object" &&
				"offset" in options.range
			) {
				const offset = options.range.offset ?? 0;
				const length = options.range.length ?? entry.body.byteLength - offset;
				slice = entry.body.slice(offset, offset + length);
			}

			return {
				...meta,
				body: new ReadableStream({
					start(controller) {
						controller.enqueue(slice);
						controller.close();
					},
				}),
			} as unknown as R2ObjectBody;
		},
	} as unknown as R2Bucket;
}

const enc = new TextEncoder();

const testRoutes: Record<string, RouteConfig> = {
	"dl.example.com": {
		preset: "public-binding",
		bucket: "RELEASES",
	},
	"podcast.example.com": {
		preset: "signed-cdn",
		origin: "https://r2-podcast.origin.example",
		secret: "PODCAST_SIGN_KEY",
		paths: {
			"/covers": { preset: "public-cdn" },
			"/latest.json": { preset: "public-cdn" },
		},
	},
	"private.example.com": {
		preset: "private-binding",
		bucket: "PRIVATE_FILES",
		secret: "PRIVATE_SIGN_KEY",
	},
	"mixed.example.com": {
		preset: "public-binding",
		bucket: "BUCKET_A",
		cors: { allowOrigin: "https://app.example.com" },
		paths: {
			"/private/": {
				preset: "private-binding",
				bucket: "PRIVATE_FILES",
				secret: "PRIVATE_SIGN_KEY",
			},
			"/assets/": {
				preset: "public-binding",
				bucket: "BUCKET_B",
				keyPrefix: "static",
				defaultCacheControl: "public, max-age=3600",
			},
		},
	},
	"other.example.com": {
		preset: "public-binding",
		bucket: "BUCKET_B",
	},
};

test("validate-config script passes on repository routes.config.ts", () => {
	const output = execFileSync("node", ["scripts/validate-config.ts"], {
		encoding: "utf8",
	});
	assert.match(output, /Validated \d+ bucket\(s\) and \d+ route\(s\):/);
});

test("resolveRoute normalizes paths, preserves directory prefix, and prevents encoded/slash bypass", () => {
	assert.equal(
		resolveRoute(testRoutes, "podcast.example.com", "/covers/ep1.jpg")?.preset,
		"public-cdn",
	);
	assert.equal(
		resolveRoute(testRoutes, "podcast.example.com", "/covers/")?.preset,
		"public-cdn",
	);
	assert.equal(
		resolveRoute(testRoutes, "podcast.example.com", "/latest.json")?.preset,
		"public-cdn",
	);
	// Prefix without trailing slash must enforce segment boundary (not fail open)
	assert.equal(
		resolveRoute(testRoutes, "podcast.example.com", "/covers-private/ep1.mp3")?.preset,
		"signed-cdn",
	);
	assert.equal(
		resolveRoute(testRoutes, "podcast.example.com", "/episodes/ep1.mp3")?.preset,
		"signed-cdn",
	);

	// Percent-encoded and double-slash variants must still hit the private override
	assert.equal(
		resolveRoute(testRoutes, "mixed.example.com", "/%70rivate/secret.pdf")?.preset,
		"private-binding",
	);
	assert.equal(
		resolveRoute(testRoutes, "mixed.example.com", "//private//secret.pdf")?.preset,
		"private-binding",
	);
	assert.equal(
		resolveRoute(testRoutes, "mixed.example.com", "/./private/secret.pdf")?.preset,
		"private-binding",
	);
	assert.equal(
		resolveRoute(testRoutes, "mixed.example.com", "/private/%2e%2e/public.txt"),
		null,
	);
});

test("signUrl and verifySignedRequest handle exact, prefix scope, UTF-8 dl, and tampering", async () => {
	const secret = "super-secret-key";
	const now = 1_800_000_000;

	const exactUrl = await signUrl({
		host: "podcast.example.com",
		path: "/episodes/Episode 01.mp3",
		secret,
		expiresAt: now + 600,
		downloadName: "节目 01.mp3",
	});

	const okResult = await verifySignedRequest(new URL(exactUrl), secret, now);
	assert.equal(okResult.ok, true);
	if (okResult.ok) {
		assert.equal(okResult.dl, "节目 01.mp3");
		assert.equal(okResult.remainingSeconds, 600);
	}

	const expiredResult = await verifySignedRequest(
		new URL(exactUrl),
		secret,
		now + 601,
	);
	assert.equal(expiredResult.ok, false);

	const tamperedPath = new URL(exactUrl);
	tamperedPath.pathname = "/episodes/ep02.mp3";
	assert.equal((await verifySignedRequest(tamperedPath, secret, now)).ok, false);

	const tamperedDl = new URL(exactUrl);
	tamperedDl.searchParams.set("dl", "evil.exe");
	assert.equal((await verifySignedRequest(tamperedDl, secret, now)).ok, false);

	const scopedUrl = await signUrl({
		host: "podcast.example.com",
		path: "/hls/ep01/seg-1.ts",
		scopePrefix: "/hls/ep01/",
		secret,
		expiresAt: now + 300,
	});
	const seg2Url = new URL(scopedUrl);
	seg2Url.pathname = "/hls/ep01/seg-2.ts";
	assert.equal((await verifySignedRequest(seg2Url, secret, now)).ok, true);

	const escapedScopeUrl = new URL(scopedUrl);
	escapedScopeUrl.pathname = "/hls/ep02/seg-1.ts";
	assert.equal((await verifySignedRequest(escapedScopeUrl, secret, now)).ok, false);

	// Scope without trailing slash must enforce path segment boundary
	const user1Scoped = await signUrl({
		host: "podcast.example.com",
		path: "/user1/a.mp3",
		scopePrefix: "/user1",
		secret,
		expiresAt: now + 300,
	});
	assert.equal((await verifySignedRequest(new URL(user1Scoped), secret, now)).ok, true);
	const user12Bypass = new URL(user1Scoped);
	user12Bypass.pathname = "/user12/secret.mp3";
	assert.equal((await verifySignedRequest(user12Bypass, secret, now)).ok, false);
});

test("public-binding preserves R2 metadata, defaults to 5m cache, serves Range 206, HEAD, 304 (including Range+If-None-Match), and 416", async () => {
	const apkBytes = enc.encode("0123456789ABCDEF");
	const env: GatewayEnv = {
		RELEASES: createMockBucket({
			"android/latest.json": {
				body: enc.encode('{"versionCode":34}'),
				httpEtag: '"etag-latest"',
				uploaded: new Date("2026-11-23T08:05:21Z"),
				httpMetadata: {
					contentType: "application/json; charset=utf-8",
					cacheControl: "no-store",
				},
			},
			"android/releases/34/App-1.0.0.apk": {
				body: apkBytes,
				httpEtag: '"etag-apk"',
				uploaded: new Date("2026-11-23T08:02:34Z"),
				httpMetadata: {
					contentType: "application/vnd.android.package-archive",
					contentDisposition: 'attachment; filename="App-1.0.0.apk"',
				},
			},
			"android/releases/34/immutable.bin": {
				body: apkBytes,
				httpEtag: '"etag-imm"',
				uploaded: new Date("2026-11-23T08:02:34Z"),
				httpMetadata: {
					contentType: "application/octet-stream",
					cacheControl: "public, max-age=31536000, immutable",
					contentDisposition: 'attachment; filename="immutable.bin"',
				},
			},
		}),
	};

	const handler = createGatewayHandler(testRoutes);

	// 1. Preserves no-store on latest.json
	const latestResp = await handler(
		new Request("https://dl.example.com/android/latest.json"),
		env,
	);
	assert.equal(latestResp.status, 200);
	assert.equal(latestResp.headers.get("cache-control"), "no-store");
	assert.equal(await latestResp.text(), '{"versionCode":34}');

	// 2. Falls back to safe 5-minute public cache when R2 metadata omits cacheControl
	const apkHead = await handler(
		new Request("https://dl.example.com/android/releases/34/App-1.0.0.apk", {
			method: "HEAD",
		}),
		env,
	);
	assert.equal(apkHead.status, 200);
	assert.equal(apkHead.headers.get("content-length"), "16");
	assert.equal(apkHead.headers.get("cache-control"), "public, max-age=300");
	assert.equal(
		apkHead.headers.get("content-disposition"),
		'attachment; filename="App-1.0.0.apk"',
	);

	// 3. Range requests (206)
	const r1 = await handler(
		new Request("https://dl.example.com/android/releases/34/App-1.0.0.apk", {
			headers: { Range: "bytes=0-3" },
		}),
		env,
	);
	assert.equal(r1.status, 206);
	assert.equal(r1.headers.get("content-range"), "bytes 0-3/16");
	assert.equal(r1.headers.get("content-length"), "4");
	assert.equal(await r1.text(), "0123");

	const rSuffix = await handler(
		new Request("https://dl.example.com/android/releases/34/App-1.0.0.apk", {
			headers: { Range: "bytes=-4" },
		}),
		env,
	);
	assert.equal(rSuffix.status, 206);
	assert.equal(rSuffix.headers.get("content-range"), "bytes 12-15/16");
	assert.equal(await rSuffix.text(), "CDEF");

	// 4. Range + If-Match mismatch -> 412 with clean error headers (no object metadata leaked)
	const rangePrecondFail = await handler(
		new Request("https://dl.example.com/android/releases/34/immutable.bin", {
			headers: {
				Range: "bytes=0-3",
				"If-Match": '"wrong-etag"',
			},
		}),
		env,
	);
	assert.equal(rangePrecondFail.status, 412);
	assert.equal(rangePrecondFail.headers.get("cache-control"), "no-store");
	assert.equal(rangePrecondFail.headers.get("content-type"), null);
	assert.equal(rangePrecondFail.headers.get("content-disposition"), null);

	// 4b. Range + matching If-Match -> 206
	const rangePrecondOk = await handler(
		new Request("https://dl.example.com/android/releases/34/immutable.bin", {
			headers: {
				Range: "bytes=0-3",
				"If-Match": '"etag-imm"',
			},
		}),
		env,
	);
	assert.equal(rangePrecondOk.status, 206);
	assert.equal(await rangePrecondOk.text(), "0123");

	// 4c. Range + matching If-None-Match -> 304 (RFC 9110 §13.2.2)
	const rangeNotMod = await handler(
		new Request("https://dl.example.com/android/releases/34/App-1.0.0.apk", {
			headers: {
				Range: "bytes=0-3",
				"If-None-Match": '"etag-apk"',
			},
		}),
		env,
	);
	assert.equal(rangeNotMod.status, 304);
	assert.equal(rangeNotMod.headers.get("cache-control"), null);

	// 5. Out-of-bounds Range -> 416 with clean error headers (must not inherit immutable cache or object content-type)
	const rBad = await handler(
		new Request("https://dl.example.com/android/releases/34/immutable.bin", {
			headers: { Range: "bytes=100-200" },
		}),
		env,
	);
	assert.equal(rBad.status, 416);
	assert.equal(rBad.headers.get("content-range"), "bytes */16");
	assert.equal(rBad.headers.get("cache-control"), "no-store");
	assert.match(rBad.headers.get("content-type") ?? "", /^text\/plain/);
	assert.equal(rBad.headers.get("content-disposition"), null);

	// 6. Conditional GET -> 304 preserving existing no-store metadata
	const notMod = await handler(
		new Request("https://dl.example.com/android/latest.json", {
			headers: { "If-None-Match": '"etag-latest"' },
		}),
		env,
	);
	assert.equal(notMod.status, 304);
	assert.equal(notMod.headers.get("cache-control"), "no-store");

	// 7. Malformed encoding, traversal guard, & unsupported methods
	assert.deepEqual(normalizeRequestPath("/android/%2e%2e/secret.txt"), {
		ok: false,
		status: 400,
	});
	const malformed = await handler(
		new Request("https://dl.example.com/android/%ZZ"),
		env,
	);
	assert.equal(malformed.status, 400);

	const postResp = await handler(
		new Request("https://dl.example.com/android/latest.json", {
			method: "POST",
		}),
		env,
	);
	assert.equal(postResp.status, 405);
});

test("multi-domain and multi-prefix public-binding isolates CachedR2 calls via props while keeping private routes uncached", async () => {
	const env: GatewayEnv = {
		BUCKET_A: createMockBucket({
			"index.json": {
				body: enc.encode('{"site":"A"}'),
				httpEtag: '"etag-a"',
				uploaded: new Date("2026-12-01T00:00:00Z"),
			},
		}),
		BUCKET_B: createMockBucket({
			"index.json": {
				body: enc.encode('{"site":"B"}'),
				httpEtag: '"etag-b"',
				uploaded: new Date("2026-12-01T00:00:00Z"),
			},
			"static/assets/logo.svg": {
				body: enc.encode("<svg/>"),
				httpEtag: '"etag-svg"',
				uploaded: new Date("2026-12-01T00:00:00Z"),
			},
		}),
		PRIVATE_FILES: createMockBucket({
			"private/secret.pdf": {
				body: enc.encode("TOPSECRET"),
				httpEtag: '"etag-secret"',
				uploaded: new Date("2026-12-01T00:00:00Z"),
			},
		}),
		PRIVATE_SIGN_KEY: "priv-secret",
	};

	const cachedCalls: Array<{ url: string; props: CachedR2Props }> = [];
	const handler = createGatewayHandler(testRoutes, {
		cachedR2: async (internalReq, props) => {
			cachedCalls.push({ url: internalReq.url, props });
			const parsed = normalizeRequestPath(new URL(internalReq.url).pathname);
			assert.equal(parsed.ok, true);
			return handleBindingBackend(internalReq, parsed.relativePath, env, {
				preset: "public-binding",
				bucket: props.bucket,
				defaultCacheControl: props.defaultCacheControl,
				overrideCacheControl: props.overrideCacheControl,
			});
		},
	});

	// Same path on two hosts -> distinct props.bucket, query stripped, outer CORS applied only where configured
	const respA = await handler(
		new Request("https://mixed.example.com/index.json?utm=1"),
		env,
	);
	assert.equal(respA.status, 200);
	assert.equal(await respA.text(), '{"site":"A"}');
	assert.equal(respA.headers.get("access-control-allow-origin"), "https://app.example.com");
	assert.equal(
		respA.headers.get("access-control-expose-headers"),
		"Accept-Ranges, Content-Range, ETag, Content-Disposition",
	);

	const respB = await handler(
		new Request("https://other.example.com/index.json?utm=2"),
		env,
	);
	assert.equal(respB.status, 200);
	assert.equal(await respB.text(), '{"site":"B"}');
	assert.equal(respB.headers.get("access-control-allow-origin"), null);

	// Same host different prefix -> bucket + keyPrefix + defaultCacheControl isolated via props
	const respAsset = await handler(
		new Request("https://mixed.example.com/assets/logo.svg"),
		env,
	);
	assert.equal(respAsset.status, 200);
	assert.equal(await respAsset.text(), "<svg/>");
	assert.equal(respAsset.headers.get("cache-control"), "public, max-age=3600");

	assert.deepEqual(cachedCalls, [
		{
			url: "https://r2.internal/index.json",
			props: {
				bucket: "BUCKET_A",
				defaultCacheControl: undefined,
				overrideCacheControl: undefined,
			},
		},
		{
			url: "https://r2.internal/index.json",
			props: {
				bucket: "BUCKET_B",
				defaultCacheControl: undefined,
				overrideCacheControl: undefined,
			},
		},
		{
			url: "https://r2.internal/static/assets/logo.svg",
			props: {
				bucket: "BUCKET_B",
				defaultCacheControl: "public, max-age=3600",
				overrideCacheControl: undefined,
			},
		},
	]);

	// Encoded/double-slash bypass attempt against private prefix must be rejected with CORS and without touching cachedR2
	const bypassAttempt = await handler(
		new Request("https://mixed.example.com/%70rivate/secret.pdf"),
		env,
	);
	assert.equal(bypassAttempt.status, 403);
	assert.equal(
		bypassAttempt.headers.get("access-control-allow-origin"),
		"https://app.example.com",
	);
	assert.equal(cachedCalls.length, 3);

	// 405 and OPTIONS preflight also carry CORS headers
	const methodNotAllowed = await handler(
		new Request("https://mixed.example.com/index.json", { method: "DELETE" }),
		env,
	);
	assert.equal(methodNotAllowed.status, 405);
	assert.equal(
		methodNotAllowed.headers.get("access-control-allow-origin"),
		"https://app.example.com",
	);

	const preflight = await handler(
		new Request("https://mixed.example.com/index.json", { method: "OPTIONS" }),
		env,
	);
	assert.equal(preflight.status, 204);
	assert.equal(
		preflight.headers.get("access-control-allow-origin"),
		"https://app.example.com",
	);
	assert.match(preflight.headers.get("access-control-allow-headers") ?? "", /Range/);

	// private-binding 404 on a CORS-enabled route also carries CORS headers
	const signedMissing = await signUrl({
		host: "mixed.example.com",
		path: "/private/does-not-exist.pdf",
		secret: "priv-secret",
		expiresAt: Math.floor(Date.now() / 1000) + 60,
	});
	const privateNotFound = await handler(new Request(signedMissing), env);
	assert.equal(privateNotFound.status, 404);
	assert.equal(
		privateNotFound.headers.get("access-control-allow-origin"),
		"https://app.example.com",
	);
});

test("signed-cdn and public-cdn handle HMAC, UTF-8 download names, and non-2xx upstream status safely", async () => {
	const now = 1_800_000_000;
	const calls: Array<{ url: string; headers: Headers; redirect?: RequestInit["redirect"] }> = [];
	const mockFetch: typeof fetch = async (input, init) => {
		const url = typeof input === "string" ? input : input.toString();
		calls.push({ url, headers: new Headers(init?.headers), redirect: init?.redirect });
		if (url.endsWith("/covers/missing.jpg")) {
			return new Response("Not Found", { status: 404 });
		}
		if (url.endsWith("/covers/error.jpg")) {
			return new Response("Unavailable", { status: 503 });
		}
		if (url.endsWith("/covers/redirect.jpg")) {
			return new Response(null, {
				status: 302,
				headers: { Location: "https://r2-podcast.origin.example/internal-target" },
			});
		}
		if (url.endsWith("/covers/ok.jpg")) {
			return new Response("JPG", {
				status: 200,
				headers: { "Content-Type": "image/jpeg" },
			});
		}
		if (url.endsWith("/covers/revalidated.jpg")) {
			return new Response(null, { status: 304 });
		}
		return new Response("MP3DATA", {
			status: 200,
			headers: {
				"Content-Type": "audio/mpeg",
				"Cache-Control": "public, max-age=31536000",
			},
		});
	};

	const handler = createGatewayHandler(testRoutes, {
		fetchImpl: mockFetch,
		now: () => now,
	});
	const env: GatewayEnv = {
		PODCAST_SIGN_KEY: "podcast-secret",
		GATEWAY_ORIGIN_SECRET: "waf-shared-secret",
	};

	// Unsigned request must be rejected without touching upstream
	const denied = await handler(
		new Request("https://podcast.example.com/episodes/ep01.mp3"),
		env,
	);
	assert.equal(denied.status, 403);
	assert.equal(calls.length, 0);

	// Signed request with UTF-8 downloadName encodes RFC 5987 Content-Disposition cleanly
	const signedUtf8 = await signUrl({
		host: "podcast.example.com",
		path: "/episodes/ep01.mp3",
		secret: "podcast-secret",
		expiresAt: now + 120,
		downloadName: "节目.mp3",
	});
	const okResp = await handler(
		new Request(signedUtf8, { headers: { Range: "bytes=0-6" } }),
		env,
	);
	assert.equal(okResp.status, 200);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].url, "https://r2-podcast.origin.example/episodes/ep01.mp3");
	assert.equal(calls[0].redirect, "manual");
	assert.equal(calls[0].headers.get("X-R2-Gateway-Secret"), "waf-shared-secret");
	assert.equal(calls[0].headers.get("range"), "bytes=0-6");
	assert.equal(okResp.headers.get("cache-control"), "private, no-store");
	assert.equal(
		okResp.headers.get("content-disposition"),
		'attachment; filename="download.mp3"; filename*=UTF-8\'\'%E8%8A%82%E7%9B%AE.mp3',
	);

	// public-cdn: 200 without Cache-Control gets default 5-minute TTL
	const okCover = await handler(
		new Request("https://podcast.example.com/covers/ok.jpg"),
		env,
	);
	assert.equal(okCover.status, 200);
	assert.equal(okCover.headers.get("cache-control"), "public, max-age=300");

	// public-cdn: 404 and 503 without Cache-Control must NOT receive default public TTL
	const missingCover = await handler(
		new Request("https://podcast.example.com/covers/missing.jpg"),
		env,
	);
	assert.equal(missingCover.status, 404);
	assert.equal(missingCover.headers.get("cache-control"), null);

	const errorCover = await handler(
		new Request("https://podcast.example.com/covers/error.jpg"),
		env,
	);
	assert.equal(errorCover.status, 503);
	assert.equal(errorCover.headers.get("cache-control"), null);

	// public-cdn: 304 without upstream Cache-Control must NOT fabricate a fresh default TTL
	const notModCover = await handler(
		new Request("https://podcast.example.com/covers/revalidated.jpg"),
		env,
	);
	assert.equal(notModCover.status, 304);
	assert.equal(notModCover.headers.get("cache-control"), null);

	// Upstream 3xx redirect must map to 502 without leaking Location / internal origin
	const redirectResp = await handler(
		new Request("https://podcast.example.com/covers/redirect.jpg"),
		env,
	);
	assert.equal(redirectResp.status, 502);
	assert.equal(redirectResp.headers.get("location"), null);
	assert.equal(redirectResp.headers.get("cache-control"), "no-store");

	// signed-cdn missing GATEWAY_ORIGIN_SECRET must fail closed with 500 without calling upstream
	const callsBeforeMissingSecret = calls.length;
	const missingOriginSecretResp = await handler(
		new Request(signedUtf8),
		{ PODCAST_SIGN_KEY: "podcast-secret" },
	);
	assert.equal(missingOriginSecretResp.status, 500);
	assert.equal(calls.length, callsBeforeMissingSecret);
});

test("private-binding requires valid signature and enforces private, no-store", async () => {
	const now = 1_800_000_000;
	const env: GatewayEnv = {
		PRIVATE_SIGN_KEY: "priv-secret",
		PRIVATE_FILES: createMockBucket({
			"docs/report.pdf": {
				body: enc.encode("PDF"),
				httpEtag: '"etag-pdf"',
				uploaded: new Date("2026-12-01T00:00:00Z"),
				httpMetadata: {
					contentType: "application/pdf",
					cacheControl: "public, max-age=86400",
				},
			},
		}),
	};

	const handler = createGatewayHandler(testRoutes, { now: () => now });

	const denied = await handler(
		new Request("https://private.example.com/docs/report.pdf"),
		env,
	);
	assert.equal(denied.status, 403);

	const signed = await signUrl({
		host: "private.example.com",
		path: "/docs/report.pdf",
		secret: "priv-secret",
		expiresAt: now + 60,
	});
	const okResp = await handler(new Request(signed), env);
	assert.equal(okResp.status, 200);
	assert.equal(okResp.headers.get("cache-control"), "private, no-store");
	assert.equal(await okResp.text(), "PDF");
});
