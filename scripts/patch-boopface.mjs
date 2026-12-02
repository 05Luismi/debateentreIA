// boopface reintenta descargar las skins con `import(new URL(..., import.meta.url))`,
// una ruta dinámica que Turbopack no sabe resolver y rompe el build. Ya
// empaquetado, ese reintento apuntaría además a archivos que no existen, así que
// el parche lo quita y deja solo el `import()` normal, que Turbopack sí empaqueta.
// Se ejecuta en `postinstall` y es idempotente.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const file = fileURLToPath(
  new URL("../node_modules/boopface/src/boopface-skins.js", import.meta.url)
)
const RETRY = /const loaded = attempt \? import\([^\n]*?\) : first\(\);/
const PATCHED = "const loaded = first(); // parcheado por scripts/patch-boopface.mjs"

if (!existsSync(file)) process.exit(0)
const src = readFileSync(file, "utf8")
if (src.includes(PATCHED)) process.exit(0)

if (!RETRY.test(src)) {
  console.warn(
    "[patch-boopface] No se encontró la línea a parchear; revisa la versión de boopface."
  )
  process.exit(0)
}
writeFileSync(file, src.replace(RETRY, PATCHED))
console.log("[patch-boopface] Skins de boopface listas para Turbopack.")
