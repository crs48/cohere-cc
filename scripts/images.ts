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
  join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
).toString("base64")

const browser = await chromium.launch()
const page = await browser.newPage()

async function draw(file: string, width: number, height: number, html: string): Promise<void> {
  await page.setViewportSize({ width, height })
  await page.setContent(`<!doctype html><style>
    @font-face { font-family: Inter; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) }
    * { margin: 0; box-sizing: border-box }
    body { width: ${width}px; height: ${height}px; overflow: hidden; font-family: Inter }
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

// What people get to see first: the sentence that greets them, and the three buttons, both as they are on the site at night.
const answers = [
  ["Agree", "#338ced", "M4.9 9.4 7.7 12.2 13.1 6.3"],
  ["Pass", "#9096a0", "M5 9H13"],
  ["Disagree", "#ea6420", "M5.7 5.7 12.3 12.3M12.3 5.7 5.7 12.3"],
]
await draw(
  "og.png",
  1200,
  630,
  `<style>
    .page { display: flex; flex-direction: column; height: 630px; padding: 80px 84px; background: #101113; color: #eeeff2; font-weight: 600 }
    .page svg { overflow: visible }
    .name { display: flex; align-items: center; gap: 18px; padding-left: 3px; font-size: 44px; letter-spacing: -0.03em }
    .greeting { margin-top: 62px; font-size: 71px; line-height: 1.17; letter-spacing: -0.042em }
    .greeting span { color: #9096a0 }
    .answers { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: auto }
    .answers div { display: flex; align-items: center; justify-content: center; gap: 14px; height: 116px; border-radius: 24px;
      background: #2a2c31; box-shadow: inset 0 0 0 2px rgb(255 255 255 / 0.08); font-size: 40px; font-weight: 500; letter-spacing: -0.02em }
  </style>
  <div class="page">
    <div class="name">
      <svg viewBox="8 12 32 24" width="60" fill="none" stroke-width="4.6" stroke-linecap="round">
        <path d="${waves[0]}" stroke="#338ced" /><path d="${waves[1]}" stroke="#ea6420" />
      </svg>
      Cohere
    </div>
    <div class="greeting">Agree, disagree or pass,<br /><span>and see where everyone stands.</span></div>
    <div class="answers">${answers
      .map(
        ([word, color, path]) =>
          `<div><svg viewBox="0 0 18 18" width="48" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="${path}" /></svg>${word}</div>`,
      )
      .join("")}</div>
  </div>`,
)
await browser.close()
