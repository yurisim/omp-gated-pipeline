import { defineConfig } from "@playwright/test";

const port = process.env.SWARM_E2E_PORT ?? "4791";
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
	testDir: "e2e",
	testMatch: "**/*.e2e.ts",
	retries: 0,
	webServer: {
		command: "bun e2e/fixture-server.ts",
		url: `${baseURL}/api/state`,
		reuseExistingServer: false,
	},
	use: { baseURL },
	projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
