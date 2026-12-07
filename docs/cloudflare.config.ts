import { defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "eave-docs",
		compatibilityDate: "2026-09-30",
		assets: {
			htmlHandling: "force-trailing-slash",
			notFoundHandling: "404-page",
		},
		domains: ["eave.nnz.one"],
	},
});
