import { BUCKETS, ROUTES, type BucketBindingKey } from "../routes.config.ts";
import {
	isBindingPreset,
	isSignedPreset,
	type RouteConfig,
	type RouteRule,
} from "../src/types.ts";

const routes: Record<string, RouteConfig<BucketBindingKey>> = ROUTES;
const errors: string[] = [];
const bucketKeys = new Set(Object.keys(BUCKETS));
const routeHosts = new Set(Object.keys(routes).map((h) => h.toLowerCase()));

function validateRule(label: string, rule: RouteRule): void {
	if (isBindingPreset(rule.preset)) {
		if (!rule.bucket) {
			errors.push(`${label}: preset "${rule.preset}" requires a "bucket"`);
		} else if (!bucketKeys.has(rule.bucket)) {
			errors.push(`${label}: bucket "${rule.bucket}" is not declared in BUCKETS`);
		}
	} else {
		if (!rule.origin) {
			errors.push(`${label}: preset "${rule.preset}" requires an "origin"`);
		} else {
			let parsed: URL;
			try {
				parsed = new URL(rule.origin);
			} catch {
				errors.push(`${label}: invalid origin URL "${rule.origin}"`);
				return;
			}
			if (parsed.protocol !== "https:") {
				errors.push(`${label}: origin "${rule.origin}" must use https://`);
			}
			if (routeHosts.has(parsed.hostname.toLowerCase())) {
				errors.push(
					`${label}: origin hostname "${parsed.hostname}" is also in ROUTES (would cause a proxy loop)`,
				);
			}
		}
	}

	if (isSignedPreset(rule.preset)) {
		if (!rule.secret || rule.secret.trim().length === 0) {
			errors.push(`${label}: preset "${rule.preset}" requires a "secret" env var name`);
		}
	}
}

for (const [host, route] of Object.entries(routes)) {
	if (!host || host.includes("/") || host.includes(" ")) {
		errors.push(`Invalid route host key: "${host}"`);
	}
	validateRule(`route "${host}"`, route);

	if (route.routePatterns) {
		if (!route.routeZone) {
			errors.push(`route "${host}": routePatterns requires "routeZone"`);
		}
		for (const pattern of route.routePatterns) {
			if (!pattern || pattern.includes(" ") || !pattern.includes("/")) {
				errors.push(`route "${host}": invalid routePattern "${pattern}"`);
			}
		}
	}

	if (route.paths) {
		for (const [prefix, override] of Object.entries(route.paths)) {
			if (!prefix.startsWith("/")) {
				errors.push(`route "${host}" path "${prefix}" must start with "/"`);
			}
			validateRule(`route "${host}" path "${prefix}"`, { ...route, ...override });
		}
	}
}

if (errors.length > 0) {
	console.error("Configuration validation failed:");
	for (const err of errors) {
		console.error(`  - ${err}`);
	}
	process.exit(1);
}

console.log(
	`Validated ${Object.keys(BUCKETS).length} bucket(s) and ${Object.keys(ROUTES).length} route(s):`,
);
for (const [host, route] of Object.entries(routes)) {
	const target =
		route.bucket !== undefined
			? `R2(${route.bucket} -> ${BUCKETS[route.bucket]})`
			: `Origin(${route.origin})`;
	console.log(`  - ${host} [${route.preset}] -> ${target}`);
}
