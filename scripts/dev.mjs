// Local run: the server on PORT (default 5300) and the screens on PORT+1, with /api and /hooks passed to the server.
// Two builders at once: give each its own PORT, e.g. `PORT=5310 npm run dev`.
import { spawn } from "node:child_process"
import os from "node:os"
import path from "node:path"
const port = Number(process.env.PORT || 5300)
// A local run never uses the live workspace's viaSocket user (13 Nov: every builder's test chats reached live).
// One user per worktree unless WORKSPACE_ID is set; connect apps once locally.
const local = `ws-local-${os.userInfo().username}-${path.basename(process.cwd())}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60)
const env = { ...process.env, CREDITS_OFF: process.env.CREDITS_OFF ?? "1", WORKSPACE_ID: process.env.WORKSPACE_ID || local, PORT: String(port), API_PORT: String(port) }
const run = (cmd, args) => spawn(cmd, args, { stdio: "inherit", env, shell: false })
const kids = [run("npx", ["tsx", "watch", "src/server/index.ts"]), run("npx", ["vite", "--port", String(port + 1), "--strictPort"])]
const stop = () => { kids.forEach(k => k.kill()); process.exit() }
process.on("SIGINT", stop); process.on("SIGTERM", stop)
