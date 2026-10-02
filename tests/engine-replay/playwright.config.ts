// Playwright configuration for the cross-engine replay gate on isolated port 5197.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 15 * 60_000,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:5197" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "node ../../node_modules/vite/bin/vite.js --config vite.config.ts",
    cwd: ".",
    url: "http://127.0.0.1:5197",
    timeout: 120_000,
    reuseExistingServer: false,
  },
});
