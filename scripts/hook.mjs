// Calls one of our AI tool endpoints on the local server the way viaSocket does (same header), to test it
// without a public address. Usage: node scripts/hook.mjs <feature>/<tool> '{"field":"value"}' [port]
import { createHmac } from "node:crypto"
process.loadEnvFile(new URL("../.env", import.meta.url))
const [route, body = "{}", port = process.env.PORT || 5300] = process.argv.slice(2)
if (!route) { console.error("Usage: node scripts/hook.mjs <feature>/<tool> '<json>' [port]"); process.exit(1) }
const header = createHmac("sha256", process.env.VIASOCKET_EMBED_SECRET).update("50agents:hooks").digest("base64url").slice(0, 32)
const r = await fetch(`http://127.0.0.1:${port}/hooks/${route}`, { method: "POST", headers: { "content-type": "application/json", "x-50agents-hook": header }, body })
console.log(r.status, await r.text())
