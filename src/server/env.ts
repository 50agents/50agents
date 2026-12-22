// Settings the whole server reads. Local runs load .env; on Embarko they are the app's env vars.
import { createHmac } from "node:crypto"
try { process.loadEnvFile() } catch { /* no .env: fine on Embarko */ }

const e = process.env
export const PORT = Number(e.PORT || 5300)
export const ON_EMBARKO = !!e.APP_NAME
/** Where viaSocket reaches our tool endpoints. Each Embarko copy (main or a builder's staging) knows its own. */
export const PUBLIC_URL = e.PUBLIC_URL || (e.APP_NAME ? `https://${e.APP_NAME}.embarko.app` : `http://localhost:${PORT}`)
/** Where the server listens: 127.0.0.1 on your own computer, 0.0.0.0 on Embarko; HOST overrides (Docker sets 0.0.0.0). */
export const HOST = (e.HOST || "").trim() || (ON_EMBARKO ? "0.0.0.0" : "127.0.0.1")
/** Sign-in cookies only over https: on Embarko, or when PUBLIC_URL is an https address (behind your own proxy). */
export const SECURE_COOKIES = ON_EMBARKO || PUBLIC_URL.startsWith("https://")
export const VS = { orgId: e.VIASOCKET_ORG_ID || "", projectId: e.VIASOCKET_PROJECT_ID || "", secret: e.VIASOCKET_EMBED_SECRET || "" }
export const READY = !!(VS.orgId && VS.projectId && VS.secret)

const derive = (what: string) => (VS.secret ? createHmac("sha256", VS.secret).update(`50agents:${what}`).digest("base64url").slice(0, 32) : "")
/** Sent by viaSocket on every tool call we define, checked by /hooks. The legacy workspace's tools carry it as is;
 *  every other workspace's carry `<workspace id>.<hookSign(id)>`, so a call lands in its own workspace and no other. */
export const HOOK_SECRET = derive("hooks")
export const hookSign = (workspaceId: string) => derive(`hooks:${workspaceId}`)
/** The end-to-end check's test login (POST /auth/test): only a holder of the viaSocket secret can make it. */
export const SMOKE_KEY = derive("smoke")
/** The test login is on for the hosted app (Embarko), for a run with no sign-in, or with SMOKE_LOGIN=1; off on a
 *  self-hosted copy otherwise, so the viaSocket secret alone never opens an Owner session there. */
export const SMOKE_LOGIN = ON_EMBARKO || e.SMOKE_LOGIN === "1"
/** TRUST_PROXY=1: this server sits behind your own reverse proxy, so the client's address is the right-most
 *  X-Forwarded-For entry (the one the proxy added). Unset: the socket's address, and X-Forwarded-For is ignored. */
export const TRUST_PROXY = e.TRUST_PROXY === "1" || ON_EMBARKO

/** Sign-in through 36Blocks: the reference id of your own 36Blocks sign-in block (public: it sits in the login page).
 *  No default: with sign-in on and no BLOCK_REF, the server warns at start and the sign-in page cannot show. */
export const BLOCK_REF = (e.BLOCK_REF || "").trim()
/** Your privacy policy (https only). Set, the 36Blocks sign-in page links it under the card; unset, it shows no legal line,
 *  so a self-hosted copy never points its people at someone else's policy. */
export const PRIVACY_URL = /^https:\/\/[^\s"<>]+$/.test((e.PRIVACY_URL || "").trim()) ? e.PRIVACY_URL!.trim() : ""
/** 36blocks only: the person whose first workspace takes over the first workspace's data. */
export const LEGACY_OWNER_EMAIL = (e.LEGACY_OWNER_EMAIL || "").trim().toLowerCase()
/**
 * How people sign in. `off`: no sign-in, everyone is a local Owner in the first workspace (a run on your own computer).
 * `password`: email and password kept by this server (scrypt), one workspace; the first Owner comes from OWNER_EMAIL and
 * OWNER_PASSWORD, and Settings, Team adds everyone else. `36blocks`: sign-in through your 36Blocks block (BLOCK_REF), with a
 * workspace per business and the team kept in 36Blocks. Unset: `off` on your computer; with AUTH_LOCAL=1 or on Embarko,
 * `36blocks` when BLOCK_REF is set, else `password`.
 */
export type AuthMode = "off" | "password" | "36blocks"
const modeSet = (e.AUTH_MODE || "").trim().toLowerCase()
export const AUTH_MODE: AuthMode = modeSet === "off" || modeSet === "password" || modeSet === "36blocks" ? modeSet
  : ON_EMBARKO || e.AUTH_LOCAL === "1" ? (BLOCK_REF ? "36blocks" : "password") : "off"
export const SIGN_IN = AUTH_MODE !== "off"
export const PASSWORDS = AUTH_MODE === "password"
/** Password sign-in's first Owner, made at start when nobody has a password yet. Change the password after the first sign-in. */
export const OWNER_EMAIL = (e.OWNER_EMAIL || "").trim().toLowerCase()
export const OWNER_PASSWORD = e.OWNER_PASSWORD || ""
/**
 * The 5-minute timer inside this server (agents' schedules, Care, clean-ups). "on" or "off"; unset: on for a server with
 * sign-in that is not on Embarko (Embarko's scheduler calls /tasks/tick instead), off for a run on your own computer.
 */
export const TIMER = e.TIMER === "on" || (e.TIMER !== "off" && !ON_EMBARKO && SIGN_IN)
const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1"])
/** A run only this computer can reach: not hosted, listening on loopback. */
export const LOCAL_RUN = !ON_EMBARKO && LOOPBACK.has(HOST)
if (!SIGN_IN && !LOOPBACK.has(HOST)) {
  // no sign-in means everyone who reaches it is an Owner: never on an address other computers can reach
  console.error(`[env] HOST=${HOST} with AUTH_MODE=off would let anyone who reaches this server in as an Owner. Set AUTH_MODE=password (or 36blocks), or HOST=127.0.0.1.`)
  process.exit(1)
}
const publicHost = (() => { try { return new URL(PUBLIC_URL).hostname.replace(/^\[|\]$/g, "") } catch { return "" } })()
if (!SIGN_IN && !LOOPBACK.has(publicHost) && modeSet !== "off") {
  // listening on 127.0.0.1 behind a proxy or a tunnel is still open to the internet: sign-in off must be said out loud
  console.error(`[env] PUBLIC_URL=${PUBLIC_URL} with no sign-in would let anyone who reaches that address in as an Owner. Set AUTH_MODE=password (or 36blocks); for a short test through a tunnel only, AUTH_MODE=off.`)
  process.exit(1)
}
if (!SIGN_IN && !LOOPBACK.has(publicHost)) console.warn(`[env] sign-in is OFF and PUBLIC_URL is ${PUBLIC_URL}: anyone with that address is an Owner. Close it as soon as the test is done.`)
if (modeSet && modeSet !== AUTH_MODE) console.warn(`[env] AUTH_MODE=${modeSet} is not off, password or 36blocks: using ${AUTH_MODE}`)
if (AUTH_MODE === "36blocks" && !BLOCK_REF) console.warn("[env] AUTH_MODE is 36blocks but BLOCK_REF is not set: set it to your 36Blocks sign-in block's reference id")
