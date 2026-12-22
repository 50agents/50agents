// The contract that draws which steps a change made under a version in its chat (KindScreens.VersionView, canvas frame
// 11): optional, set only by automations, so AI agents, apps and browser agents draw their chat exactly as before; and
// Agents' Thread draws it after its own VersionLine, never in place of it (Undo stays). The card itself is a screen file
// (Vite-only imports), checked in the browser; the record behind it is tested in server/job01.test.ts.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"

const src = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8")

test("VersionView is optional in KindScreens", () => {
  assert.match(src("../agents/parts.tsx"), /VersionView\?: ComponentType<\{ a: AgentFull; v: \{ n: number; what: string; undone: boolean \} \}>/)
})

test("Agents' chat draws a kind's VersionView after its own VersionLine, only when the kind has one", () => {
  assert.match(src("../agents/client.tsx"), /\{m\.version && <VersionLine agent=\{a\} v=\{m\.version\} \/>\}\{m\.version && VersionView && <VersionView a=\{a\} v=\{m\.version\} \/>\}/)
})

test("automations sets it; the other kinds do not", () => {
  assert.match(src("./agent-kind.tsx"), /VersionView: VersionChanges/)
  for (const other of ["apps", "browser"]) assert.doesNotMatch(src(`../${other}/agent-kind.tsx`), /VersionView/)
})
