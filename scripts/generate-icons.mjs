// Renders the home-screen / PWA icons in public/ from assets/app-icon.svg.
// Run after changing the source mark: npm run icons
//
// sharp is not a direct dependency: Next.js installs it for image optimisation.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const source = await readFile(new URL('../assets/app-icon.svg', import.meta.url))
const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url))

// Full-bleed square. Android masks it to the launcher shape; iOS rounds the corners itself.
const square = (size) => sharp(source).resize(size, size)

// Rounded square with transparent corners, for places that show the icon as-is
// (desktop installs, the browser's install prompt).
function rounded(size) {
  const r = Math.round(size * 0.22)
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<rect width="${size}" height="${size}" rx="${r}" fill="#fff"/></svg>`
  )
  return square(size).composite([{ input: mask, blend: 'dest-in' }])
}

const outputs = {
  'icon-192.png': rounded(192),
  'icon-512.png': rounded(512),
  'icon-maskable-512.png': square(512),
  // iOS ignores transparency and fills it with black, so drop the alpha channel.
  'apple-touch-icon.png': square(180).removeAlpha(),
}

await Promise.all(
  Object.entries(outputs).map(([name, image]) => image.png({ compressionLevel: 9 }).toFile(out(name)))
)
console.log(`Wrote ${Object.keys(outputs).join(', ')} to public/`)
