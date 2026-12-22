// A5: the operator's causes for browser runs, the masking, and the submit gate's checks.
import { test } from "node:test"
import assert from "node:assert/strict"
import { causeOf, looksSubmitted, masked, mayGoOn, sideOf, UNSENT_WORDS } from "./causes"

test("each failure kind gets its cause and side", () => {
  const c = (status: string, recap: string, output?: string) => causeOf({ status, recap, output }).cause
  assert.equal(c("failed", "Its browser could not finish: no answer from viaSocket after 10 minutes"), "no-answer")
  assert.equal(c("failed", "Its browser could not finish: viaSocket: insufficient_credits"), "viasocket-credits")
  assert.equal(c("failed", "Its browser could not finish: viaSocket answered 429 to the send"), "viasocket-busy")
  assert.equal(c("failed", "Its browser could not finish: viaSocket: model error"), "viasocket-error")
  assert.equal(c("failed", "Its browser could not finish: It is already working; this waits until it is done."), "browser-error")
  assert.equal(c("failed", "Stopped before it finished: the app restarted. It runs again at its next time."), "restart")
  assert.equal(c("failed", "The site showed a CAPTCHA and no other source had the prices."), "gave-up-check")
  assert.equal(c("failed", "The page needs a sign-in."), "gave-up-sign-in")
  assert.equal(c("failed", "The pricing page answered 403."), "gave-up-blocked")
  assert.equal(c("failed", "The page was not found (404)."), "gave-up-not-found")
  assert.equal(c("failed", "Nothing useful."), "gave-up")
  assert.equal(c("stopped", "Stopped: this run reached its 200-credit limit. You can raise it in Settings, Autonomy."), "cap")
  assert.equal(c("stopped", "Stopped by you."), "stopped")
  assert.equal(c("stopped", `${UNSENT_WORDS} The page: shop.example/thank-you.`), "unsent-submit")
  assert.equal(c("done", "Checked three pages."), "ok")
  assert.equal(c("waits", "Asked"), "waits")
  assert.equal(sideOf("no-answer"), "viasocket")
  assert.equal(sideOf("viasocket-credits"), "viasocket")
  assert.equal(sideOf("gave-up-check"), "site")
  assert.equal(sideOf("browser-error"), "ours")
  assert.equal(sideOf("ok"), "none")
})

test("the counts come from the answer's lines, never its text", () => {
  const out = "Title: Prices\nSummary: Done\nSign-in needed: https://a.example/login\nNeeds a person: https://b.example | use the feed\nAsk: Submit the form on c.example | Name: Ravi\nDone: yes\nRecap: ok"
  const r = causeOf({ status: "done", recap: "ok", output: out })
  assert.deepEqual({ s: r.signIns, c: r.checks, a: r.asks, reason: r.reason }, { s: 1, c: 1, a: 1, reason: null })
})

test("a reason never carries an email, a long number or a query string", () => {
  const m = masked("Failed for ravi.k@acme.example on https://shop.example/cart?token=abc123 order 4111 1111 1111 1111")
  assert.doesNotMatch(m, /ravi|abc123|4111/)
  assert.match(m, /<email>.*https:\/\/shop\.example\/cart .*<number>/)
  assert.ok(masked("x".repeat(400)).length <= 160)
})

test("a page reads as a sent form by its path or its title", () => {
  for (const url of ["https://shop.example/checkout/thank-you", "https://a.example/thanks", "https://a.example/order-complete", "https://a.example/booking-confirmed/", "https://a.example/form/submitted", "https://a.example/checkout/success"])
    assert.equal(looksSubmitted({ url }), true, url)
  assert.equal(looksSubmitted({ url: "https://a.example/x", title: "Thank you for your order!" }), true)
  assert.equal(looksSubmitted({ url: "https://a.example/x", title: "Booking confirmed" }), true)
  for (const url of ["https://n8n.io/pricing", "https://a.example/blog/thank-you-notes-for-teachers", "https://a.example/login/success", "https://a.example/confirmation-bias", "https://httpbin.org/forms/post", "not a url"])
    assert.equal(looksSubmitted({ url }), false, url)
  assert.equal(looksSubmitted({ url: "https://a.example/pricing", title: "Pricing: thank you notes" }), false)
})

test("an Approve starts the submit run only for this agent's own submit, still open until this tap", () => {
  const ask = { kind: "submit", agent: "agent-a", status: "open" }
  assert.equal(mayGoOn(ask, "agent-a"), true)
  assert.equal(mayGoOn(undefined, "agent-a"), false, "a card we never opened")
  assert.equal(mayGoOn({ ...ask, agent: "agent-b" }, "agent-a"), false, "another agent's card")
  assert.equal(mayGoOn({ ...ask, kind: "person" }, "agent-a"), false, "a sign-in card")
  assert.equal(mayGoOn({ ...ask, status: "answered" }, "agent-a"), false, "already answered")
  assert.equal(mayGoOn(ask, undefined), false)
})

test("review fixes: tokens are masked, and a reason from the page is a short hint", () => {
  assert.doesNotMatch(masked("Its browser could not finish: session ab12cd34ef56gh78ij90 expired"), /ab12cd34/)
  assert.match(masked("price went from 1200 to 1500"), /1200/, "short numbers stay")
  const r = causeOf({ status: "failed", recap: "The page needs a sign-in. " + "x".repeat(300) })
  assert.equal(r.cause, "gave-up-sign-in")
  assert.ok((r.reason ?? "").length <= 80)
})
