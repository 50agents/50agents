// Firebase Cloud Messaging, called directly (HTTP v1), with nothing in between: no firebase-admin, no Expo push service.
// The server signs itself in with a Firebase service account (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL,
// FIREBASE_PRIVATE_KEY; or FIREBASE_SERVICE_ACCOUNT, the JSON or a path to it), swaps
// that for a short-lived Google access token, and posts one message per phone. Only node:crypto and fetch.
import fs from "node:fs"
import { createSign } from "node:crypto"

type Account = { project_id: string; client_email: string; private_key: string; token_uri?: string }
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
const b64 = (v: unknown) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url")

let account: Account | null | undefined
/** The service account, read once. null: not set, so pushes are off (the app works the same without them).
 *  Preferred: the three keys FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY (one value each, easy to
 *  read and change in a host's dashboard). Fallback: FIREBASE_SERVICE_ACCOUNT, the whole JSON or a path to the file. */
export function serviceAccount(): Account | null {
  if (account !== undefined) return account
  account = null
  const unquote = (s: string | undefined) => (s ?? "").trim().replace(/^"(.*)"$/s, "$1")
  const projectId = unquote(process.env.FIREBASE_PROJECT_ID), clientEmail = unquote(process.env.FIREBASE_CLIENT_EMAIL), privateKey = unquote(process.env.FIREBASE_PRIVATE_KEY)
  if (projectId || clientEmail || privateKey) {
    if (projectId && clientEmail && privateKey) account = { project_id: projectId, client_email: clientEmail, private_key: privateKey.replace(/\\n/g, "\n") }
    else console.error("[push] FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must all be set; pushes are off")
    return account
  }
  const v = (process.env.FIREBASE_SERVICE_ACCOUNT ?? "").trim()
  if (!v) return null
  try {
    const raw = v.startsWith("{") ? v : fs.readFileSync(v, "utf8")
    const a = JSON.parse(raw) as Partial<Account>
    if (a.project_id && a.client_email && a.private_key) account = { project_id: a.project_id, client_email: a.client_email, private_key: a.private_key.replace(/\\n/g, "\n"), token_uri: a.token_uri }
    else console.error("[push] FIREBASE_SERVICE_ACCOUNT is missing project_id, client_email or private_key; pushes are off")
  } catch (err) { console.error("[push] FIREBASE_SERVICE_ACCOUNT could not be read; pushes are off:", (err as Error).message) }
  return account
}

/** Tests only: a stand-in account and fetch, so no test ever reaches Google. */
let fetchFn: typeof fetch = (...a) => fetch(...a)
export const fcmForTest = (t: { account?: Account | null; fetch?: typeof fetch }) => { if ("account" in t) account = t.account; if (t.fetch) fetchFn = t.fetch; cached = null }

let cached: { token: string; until: number } | null = null
/** A Google access token for FCM, kept until a minute before it runs out (they last an hour). */
async function accessToken(a: Account): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token
  const now = Math.floor(Date.now() / 1000), url = a.token_uri || "https://oauth2.googleapis.com/token"
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: a.client_email, scope: SCOPE, aud: url, iat: now, exp: now + 3600 })}`
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(a.private_key, "base64url")}`
  const r = await fetchFn(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() })
  const body = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number; error?: string; error_description?: string }
  if (!r.ok || !body.access_token) throw new Error(`Google refused the service account: ${body.error_description || body.error || r.status}`)
  cached = { token: body.access_token, until: Date.now() + Math.max(60, (body.expires_in ?? 3600) - 60) * 1000 }
  return cached.token
}

export type Push = { title: string; body?: string; /** The screen a tap opens, a path inside the app ("/needs"). */ path: string }
/** What one send came to. `dead`: FCM no longer knows this token (the app was removed, or the token changed): forget it. */
export type Sent = { ok: true } | { ok: false; dead: boolean; error: string }

/** Sends one push to one phone's FCM token. Never throws: the answer says what happened. */
export async function sendToToken(token: string, p: Push): Promise<Sent> {
  const a = serviceAccount()
  if (!a) return { ok: false, dead: false, error: "pushes are off (no Firebase keys set)" }
  try {
    const message = {
      token,
      notification: { title: p.title.slice(0, 120), ...(p.body ? { body: p.body.slice(0, 300) } : {}) },
      data: { path: p.path },
      android: { priority: "high", notification: { channel_id: "default" } },
      apns: { payload: { aps: { sound: "default" } } },
    }
    const r = await fetchFn(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
      method: "POST", headers: { authorization: `Bearer ${await accessToken(a)}`, "content-type": "application/json" }, body: JSON.stringify({ message }),
    })
    if (r.ok) return { ok: true }
    const body = await r.json().catch(() => ({})) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } }
    const code = body.error?.details?.find(d => d.errorCode)?.errorCode ?? body.error?.status ?? String(r.status)
    // UNREGISTERED: the token is gone for good. A 400 on the token itself (INVALID_ARGUMENT) means the same for us.
    return { ok: false, dead: code === "UNREGISTERED" || r.status === 404 || code === "INVALID_ARGUMENT", error: `${code}: ${body.error?.message ?? ""}`.trim() }
  } catch (err) { return { ok: false, dead: false, error: (err as Error).message } }
}
