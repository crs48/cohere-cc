import { defineConfig, devices } from "@playwright/test"

const DEVICES = { iphone: "iPhone 15", android: "Pixel 7", desktop: "Desktop Chrome" }

/**
 * Every device gets a server and a database to itself, so that they do not count each other's
 * answers. Set DEVICE to test only one of them, or several at once from different terminals.
 */
const targets = Object.entries(DEVICES)
  .map(([name, device], i) => ({ name, device, port: 3101 + i }))
  .filter(({ name }) => !process.env.DEVICE || name === process.env.DEVICE)

/** Runs against the site as it is in production: `npm run build` first. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 4,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: targets.map(({ name, device, port }) => ({
    name,
    use: { ...devices[device], baseURL: `http://localhost:${port}` },
  })),
  webServer: targets.map(({ port }) => ({
    command: "node e2e/server.ts",
    url: `http://localhost:${port}/healthz`,
    env: { PORT: String(port), NODE_ENV: "production" },
    stdout: "ignore",
    stderr: "pipe",
  })),
})
