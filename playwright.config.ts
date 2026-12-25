import { defineConfig, devices } from "@playwright/test"

const DEVICES = { iphone: "iPhone 15", android: "Pixel 7", desktop: "Desktop Chrome" }

/**
 * Runs against the site as it is in production: `npm run build` first. With LIVE_URL it goes to
 * the live site instead, but only for the one test that does nothing but look.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: process.env.LIVE_URL
    ? "live.spec.ts"
    : [
        "app.spec.ts",
        "care.spec.ts",
        "feel.spec.ts",
        "people.spec.ts",
        "review.spec.ts",
        "signin.spec.ts",
        "sit.spec.ts",
      ],
  fullyParallel: true,
  workers: 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  // Only there to end what hangs. On a computer that is busy with something else, a long story can take this long.
  timeout: 60_000,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: Object.entries(DEVICES).map(([name, device]) => ({ name, use: devices[device] })),
})
