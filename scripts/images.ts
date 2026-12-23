/**
 * Draws the app icons and the picture that link previews show, from public/icon.svg.
 * Run it again after changing the logo:  node scripts/images.ts
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const root = join(import.meta.dirname, "..")
const icon = readFileSync(join(root, "public/icon.svg"), "utf8")
const square = icon.replace(/rx="\d+"/, "")
const waves = icon.match(/<path d="([^"]+)"/g)!.map((path) => path.slice(9, -1))
const font = readFileSync(
  join(root, "node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2"),
).toString("base64")

const browser = await chromium.launch()
const page = await browser.newPage()

async function draw(file: string, width: number, height: number, html: string): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Grotesk; font-weight: 400 900; src: url(data:font/woff2;base64,${font}) }
    * { margin: 0; box-sizing: border-box }
    body { width: ${width}px; height: ${height}px; overflow: hidden; font-family: Grotesk }
    svg { display: block }
  </style>${html}`)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(root, "public", file), omitBackground: true })
  console.log(`public/${file}`)
}

await draw("icon-192.png", 192, 192, icon)
await draw("icon-512.png", 512, 512, icon)
await draw("apple-touch-icon.png", 180, 180, square)
// Android crops these to a shape of its own, so the logo keeps to the middle.
const roomy = square
  .replace('viewBox="0 0 48 48"', 'viewBox="-6 -6 60 60"')
  .replace('<rect width="48" height="48"', '<rect x="-6" y="-6" width="60" height="60"')
await draw("icon-maskable-512.png", 512, 512, roomy)

// The same two waves, running all the way across.
const long = (d: string) => {
  const [, y] = d.match(/^M10 ([\d.]+)/)!
  return `M-18 ${y}${"c4.7-6.2 9.3-6.2 14 0s9.3 6.2 14 0".repeat(5)}`
}
await draw(
  "og.png",
  1200,
  630,
  `<div style="height: 630px; background: #15171c; color: #fff; padding: 72px 80px; position: relative">
    <div style="font-size: 44px; font-weight: 800; letter-spacing: -0.035em">Cohere</div>
    <div style="font-size: 104px; font-weight: 800; letter-spacing: -0.045em; line-height: 1; margin-top: 56px">Find common ground</div>
    <div style="font-size: 38px; margin-top: 26px; color: #b9bec8">Agree, disagree or pass. See where everyone stands.</div>
    <svg viewBox="0 12 94 24" width="1200" style="position: absolute; left: 0; bottom: -52px" fill="none" stroke-width="3.2">
      <path d="${long(waves[0]!)}" stroke="#338ced" />
      <path d="${long(waves[1]!)}" stroke="#ea6420" />
    </svg>
  </div>`,
)
await browser.close()
