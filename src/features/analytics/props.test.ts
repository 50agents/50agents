// What may leave the app: only the 8 events, only their keys, only plain values. No email, name, message text, app data or credential.
import { test } from "node:test"
import assert from "node:assert/strict"
import { cleanEvent, cleanPerson, EVENTS, kindWord, refOf, scrubCapture, scrubChain, scrubUrl } from "./props"

test("the 8 events keep exactly the names and properties of the spec", () => {
  assert.deepEqual(Object.keys(EVENTS), ["signed_up", "draft_sent", "prefill_sent", "captain_message_sent", "connection_added", "build_created", "run_completed", "activated", "credits_purchased"])
  assert.deepEqual(EVENTS.run_completed, ["kind", "status"])
  assert.deepEqual(EVENTS.activated, ["kind", "hours_since_signup"])
  assert.deepEqual(EVENTS.signed_up, ["utm_source", "utm_medium", "utm_campaign", "utm_content", "lv", "ref", "last_utm_source", "last_utm_medium", "last_utm_campaign", "last_utm_content", "draft_present"])
})

test("an event keeps only its allowed keys: email, name, message text and app data are dropped", () => {
  const sneaky = { thread_new: true, email: "a@b.co", name: "Asha Rao", message: "Chase unpaid invoices for Acme Ltd", text: "hi", rows: [1, 2], token: "sk-123", app_data: { x: 1 } }
  assert.deepEqual(cleanEvent("captain_message_sent", sneaky), { thread_new: true })
  assert.deepEqual(cleanEvent("connection_added", { app: "gmail", account: "asha@acme.com" }), { app: "gmail" })
  assert.deepEqual(cleanEvent("credits_purchased", { amount_usd: 19, card: "4242" }), { amount_usd: 19 })
  assert.equal(cleanEvent("message_text", { x: 1 }), null, "a name that is not one of the 8")
})

test("even under an allowed key, an email, a sentence or an object never passes", () => {
  assert.deepEqual(cleanEvent("connection_added", { app: "asha@acme.com" }), {})
  assert.deepEqual(cleanEvent("draft_sent", { utm_content: "Chase my unpaid invoices today please" }), {})
  assert.deepEqual(cleanEvent("build_created", { kind: { name: "Morning mail" } }), {})
  assert.deepEqual(cleanEvent("signed_up", { utm_source: "50agents.com", utm_content: "chase-unpaid-invoices__hero", ref: "www.google.com/search", draft_present: true }),
    { utm_source: "50agents.com", utm_content: "chase-unpaid-invoices__hero", ref: "www.google.com/search", draft_present: true })
  assert.deepEqual(cleanPerson({ workspace_id: "ws-c1", signup_date: "2026-11-18T10:00:00.000Z", email: "a@b.co", name: "Asha", utm_source: "x" }), { workspace_id: "ws-c1", signup_date: "2026-11-18T10:00:00.000Z", utm_source: "x" })
})

test("an agent kind is a fixed word, never a name", () => {
  assert.equal(kindWord("normal"), "ai_agent")
  assert.equal(kindWord("browser"), "browser_agent")
  assert.equal(kindWord("Morning mail"), "other")
})

test("addresses lose everything but utm_* and lv: the ask in ?draft= never goes out", () => {
  assert.equal(scrubUrl("https://app.example.com/chief/new?draft=Chase%20Acme%20for%20%24500&utm_source=50agents.com&lv=orbit#x"), "https://app.example.com/chief/new?utm_source=50agents.com&lv=orbit")
  assert.equal(refOf("https://www.google.com/search?q=my+secret+words#a"), "www.google.com/search")
  assert.equal(refOf("not a url"), undefined)
})

test("PostHog's before_send: allow-listed keys on our events, scrubbed addresses and no words from the page on any event", () => {
  const ours = scrubCapture({ event: "captain_message_sent", properties: { thread_new: true, message: "secret", $current_url: "http://x/chief/new?draft=secret", $browser: "Chrome" }, $set: { email: "a@b.co", workspace_id: "ws-1", name: "Asha" } })!
  assert.deepEqual(ours.properties, { thread_new: true, $current_url: "http://x/chief/new", $browser: "Chrome" })
  assert.deepEqual(ours.$set, { workspace_id: "ws-1" })
  const click = scrubCapture({ event: "$autocapture", properties: { $el_text: "Send to Asha", $elements: [{ text: "x" }], $elements_chain: 'button.btn:nth-child="1"nth-of-type="1"text="Send to Asha"attr__aria-label="Asha"attr__class="btn";div:nth-child="2"', $referrer: "http://x/chief/new?draft=secret" } })!
  assert.equal(click.properties?.$el_text, undefined)
  assert.equal(click.properties?.$elements, undefined)
  assert.equal(click.properties?.$elements_chain, 'button.btn:nth-child="1"nth-of-type="1";div:nth-child="2"')
  assert.equal(click.properties?.$referrer, "http://x/chief/new")
  assert.equal(scrubChain('a:text="a \\"b\\" c"nth-child="1"'), "a:nth-child=\"1\"")
  assert.equal(scrubCapture(null), null)
})

test("before_send keeps posthog-js's own token and distinct_id on our 8 events (dropping them made PostHog reject every custom event)", () => {
  for (const event of Object.keys(EVENTS)) {
    const out = scrubCapture({ event, properties: { token: "phc_x", distinct_id: "p-1", $lib: "web", $groups: { workspace: "ws-1" }, message: "secret" } })!
    assert.equal(out.properties?.token, "phc_x", event)
    assert.equal(out.properties?.distinct_id, "p-1", event)
    assert.equal(out.properties?.$lib, "web")
    assert.equal(out.properties?.message, undefined)
  }
})
