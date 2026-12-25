import { createHash } from "node:crypto"
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { brotliCompressSync, gzipSync } from "node:zlib"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

const root = import.meta.dirname

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker(), precompress()],
  resolve: { alias: { "@": join(root, "src") } },
  build: { assetsInlineLimit: 0 },
  // Bluesky sends people back to this address, but never to "localhost".
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:3001" } },
})

const built = (directory: string): string[] =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(directory.length + 1))
    .sort()

/** Tells src/service-worker.js which files to keep, and gives it a version that changes when any of them does. */
function serviceWorker(): Plugin {
  const directory = join(root, "dist")
  return {
    name: "service-worker",
    apply: "build",
    writeBundle() {
      const source = readFileSync(join(root, "src/service-worker.js"), "utf8")
      const version = createHash("sha256").update(source)
      const files = built(directory)
      for (const file of files) version.update(file).update(readFileSync(join(directory, file)))

      // Characters beyond Western European ones are rare enough to fetch when they turn up.
      const kept = files.filter((file) => /^assets\/|^icon|\.webmanifest$/.test(file) && !file.includes("latin-ext"))
      const worker = source
        .replace("__VERSION__", version.digest("hex").slice(0, 12))
        .replace('["__FILES__"]', JSON.stringify(kept.map((file) => `/${file}`)))
      writeFileSync(join(directory, "sw.js"), worker)
    },
  }
}

/** Puts compressed copies next to the text files, so that the server never has to do it while somebody waits. */
function precompress(): Plugin {
  const directory = join(root, "dist")
  return {
    name: "precompress",
    apply: "build",
    writeBundle: {
      order: "post",
      sequential: true,
      handler() {
        for (const file of built(directory)) {
          if (!/\.(js|css|svg|txt|webmanifest)$/.test(file)) continue
          const content = readFileSync(join(directory, file))
          writeFileSync(join(directory, `${file}.br`), brotliCompressSync(content))
          writeFileSync(join(directory, `${file}.gz`), gzipSync(content, { level: 9 }))
        }
      },
    },
  }
}
