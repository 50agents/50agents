// Manager-only cleanup: moves the memory of agents, apps and automations that no longer exist to Forgotten (each note
// archived, so it comes back for 30 days; the timer deletes it after). Dry run unless --run.
// Usage: npx tsx src/features/memory/server/archive-orphans.ts <workspace viaSocket user> [--keep <owner id> ...] [--run]
import { ViaSocket } from "viasocket-apps"

const args = process.argv.slice(2), run = args.includes("--run")
const ws = args[0]
const k = args.indexOf("--keep"), keep = new Set(k < 0 ? [] : args.slice(k + 1).filter(a => !a.startsWith("--")))
if (!ws || ws.startsWith("--")) { console.error("Usage: archive-orphans.ts <workspace> [--keep <owner id> ...] [--run]"); process.exit(1) }
process.loadEnvFile(new URL("../../../../.env", import.meta.url))
const e = process.env
const folder = ws.replace(/[^A-Za-z0-9_.@-]/g, "-")
const user = new ViaSocket({ orgId: e.VIASOCKET_ORG_ID!, projectId: e.VIASOCKET_PROJECT_ID!, secret: e.VIASOCKET_EMBED_SECRET! }).user(ws, { memorySpaces: { [`${folder}/*`]: "write" } })
const mem = <T,>(method: "GET" | "DELETE", path: string, body?: unknown) => user.memory.call<T>(method, path, body)

const { spaces } = await mem<{ spaces: { name: string }[] }>("GET", "/spaces")
let total = 0
for (const s of spaces.filter(s => s.name.startsWith(`${folder}/`))) {
  const owner = s.name.slice(folder.length + 1)
  if (keep.has(owner)) { console.log(`keep  ${owner}`); continue }
  const { notes } = await mem<{ notes: { path: string; status: string }[] }>("GET", `/index?${new URLSearchParams({ space: s.name, limit: "500" })}`)
  const live = notes.filter(n => n.status === "active")
  total += live.length
  console.log(`${run ? "forget" : "would forget"}  ${owner}  ${live.length} notes`)
  if (run) for (const n of live) await mem("DELETE", "/notes", { space: s.name, path: n.path, archive: true })
}
console.log(`${run ? "Forgot" : "Would forget"} ${total} notes. ${run ? "They can be brought back for 30 days." : "Add --run to do it."}`)
