import { defineConfig, devices } from "@playwright/test"

const DEVICES = { iphone: "iPhone 15", android: "Pixel 7", desktop: "Desktop Chrome" }

/** Runs against the site as it is in production: `npm run build` first. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: Object.entries(DEVICES).map(([name, device]) => ({ name, use: devices[device] })),
})
