// Spec team-confirm-identity (18 Nov): "Confirm it's you" signs out, and the sign-in lands back on Settings > Team.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { LoginUser } from "viasocket-apps"

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "team-confirm-"))
process.env.WORKSPACE_ID = "ws-test-team-confirm-never-real"
process.env.AUTH_LOCAL = "1"; process.env.AUTH_MODE = "36blocks"; process.env.BLOCK_REF ||= "test-block-ref"
process.env.VIASOCKET_ORG_ID ||= "test-org"; process.env.VIASOCKET_PROJECT_ID ||= "test-project"; process.env.VIASOCKET_EMBED_SECRET ||= "test-secret"
const W = await import("./workspace")
const { auth } = await import("./auth")
const { viasocket } = await import("./viasocket")

W.createWorkspace("9201", "Confirm Co", false, "p-confirm")
const person = { id: 4343, name: "Ravi", email: "ravi@confirm.test", companies: [{ id: 9201, name: "Confirm Co", roleId: 1, roleName: "Owner" }], currentCompany: { id: 9201, role: { id: 1, name: "Owner", isDefault: false } } } as LoginUser
;(viasocket().login as { details: (t: string) => Promise<LoginUser> }).details = async () => person

const cookiesOf = (r: Response) => Object.fromEntries((r.headers.getSetCookie?.() ?? []).map(c => c.split(";")[0].split("=")).map(([k, ...v]) => [k, v.join("=")]))
const jar = (c: Record<string, string>) => Object.entries(c).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; ")

test("confirming lands back on Settings > Team, once", async () => {
  const out = await auth.request("/auth/logout?next=/settings/team")
  const cookies = cookiesOf(out)
  assert.equal(cookies.back, "%2Fsettings%2Fteam")
  const cb = await auth.request("/auth/callback?proxy_auth_token=tok", { headers: { cookie: jar({ back: decodeURIComponent(cookies.back) }) } })
  assert.equal(cb.headers.get("location"), "/settings/team")
  assert.equal(cookiesOf(cb).back ?? "", "", "used once")
  const again = await auth.request("/auth/callback?proxy_auth_token=tok")
  assert.equal(again.headers.get("location"), "/")
})

test("only a path on this app is kept", async () => {
  for (const bad of ["https://evil.test", "//evil.test", "/\\evil", "/a?b=1"]) {
    const out = await auth.request(`/auth/logout?next=${encodeURIComponent(bad)}`)
    assert.equal(cookiesOf(out).back ?? "", "", bad)
  }
})
