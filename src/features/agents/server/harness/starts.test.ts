// Stage 6: an AI agent wakes on any app's start from viaSocket's catalog, checked by key with its required fields.
import { test } from "node:test"
import assert from "node:assert/strict"

const catalog = {
  appInfo: async (slug: string) => slug === "slack" ? { slug, serviceId: "svc-slack", name: "Slack", actions: [
    { key: "New_Message_In_Channel", name: "New message in a channel", description: "", type: "trigger" as const },
    { key: "Send_Message", name: "Send message", description: "", type: "action" as const }] }
    : slug === "gmail" ? { slug, serviceId: "svc-gmail", name: "Gmail", actions: [{ key: "New_Email_Arrives", name: "New email", description: "", type: "trigger" as const }] } : null,
  fieldsOf: async (_s: string, key: string) => key === "New_Message_In_Channel" ? [{ key: "channel", label: "Channel", required: true }, { key: "botMessages", required: false }] : [],
}

test("a start is checked against the catalog: unknown app, unknown key, missing fields, Gmail by default", async () => {
  const S = await import("./starts")
  S.setDesignForTest(catalog)
  assert.match(String(await S.startOf("nope", "X")), /not an app viaSocket knows/)
  assert.match(String(await S.startOf("slack", undefined)), /Say which Slack start wakes it[\s\S]*New_Message_In_Channel/)
  assert.match(String(await S.startOf("slack", "Made_Up")), /Slack has no start "Made_Up"/)
  assert.match(String(await S.startOf("slack", "New_Message_In_Channel")), /needs channel \(Channel\) in event_fields/)
  const ok = await S.startOf("slack", "New_Message_In_Channel", { channel: "C123", extra: { x: 1 } })
  assert.deepEqual(ok, { app: "slack", event: "New_Message_In_Channel", name: "New message in a channel in Slack", fields: { channel: "C123" } })
  assert.equal((await S.startOf("gmail", undefined) as { event: string }).event, "New_Email_Arrives")
})

test("the wake keeps the start, its fields and its words, cleaned", async () => {
  const { cleanWake, wakeWords } = await import("../wake")
  const w = cleanWake({ type: "watch", app: "Slack", event: "New_Message_In_Channel", fields: { channel: "C1", bad: { a: 1 }, "x y": 2 }, word: "New message in a channel\nin Slack" })
  assert.deepEqual(w, { type: "watch", app: "slack", minutes: 15, event: "New_Message_In_Channel", fields: { channel: "C1" }, word: "New message in a channel in Slack" })
  assert.match(wakeWords(w!), /^New message in a channel in Slack, checked about every 15 minutes$/)
  assert.equal(cleanWake({ type: "watch", app: "slack", event: "bad key!" })!.type, "watch")
  assert.equal((cleanWake({ type: "watch", app: "slack", event: "bad key!" }) as { event?: string }).event, undefined)
})

test("stage 6 fix: an app with many starts lists every key, the ones closest to the ask first (Stripe's payments past 25)", async () => {
  const S = await import("./starts")
  const filler = ["Quote_Canceled", "Quote_Accepted", "Promotion_Code_Updated", "New_Promotion_Code", "Product_Updated", "Product_Deleted", "New_Product", "Price_Updated", "Price_Deleted", "New_Price",
    "Plan_Updated", "Plan_Deleted", "New_Plan", "Payout_Updated", "Payout_Paid", "Payout_Failed", "New_Payout", "Payment_Method_Updated", "Payment_Method_Detached", "Payment_Method_Attached",
    "Invoice_Voided", "Invoice_Upcoming", "Invoice_Updated", "Invoice_Sent", "Invoice_Paid", "Invoice_Finalized", "New_Invoice", "Customer_Updated", "Customer_Deleted", "New_Customer"]
  const starts = [...filler, "Charge_Succeeded", "Charge_Failed", "Charge_Refunded", "Payment_Intent_Succeeded", "Payment_Intent_Failed"].map(k => ({ key: k, name: k.replace(/_/g, " ") }))
  const text = S.startsList(starts, "a new successful payment charge")
  for (const k of ["Charge_Succeeded", "Payment_Intent_Succeeded", "Charge_Refunded", "Quote_Canceled"]) assert.match(text, new RegExp(k), `${k} is listed`)
  assert.ok(text.indexOf("Charge_Succeeded") < text.indexOf("Quote_Canceled"), "the closest come first")
})

test("stage 8 (Captain's D2b): a catalog-checked event sets the start whatever the starts words say", async () => {
  const S = await import("./starts")
  S.setDesignForTest(catalog)
  const { startsOnEvent, watchedApp } = await import("../asked")
  const words = "When a Slack message is posted"
  assert.equal(startsOnEvent(words), false) // the words alone read as no event
  // the words name no app of the two: the event finds the app whose catalog has it
  const s = await S.startFor(watchedApp("when someone pings", ["gmail", "slack"]), ["gmail", "slack"], "New_Message_In_Channel", { channel: "C1" }, words)
  assert.equal((s as { app: string }).app, "slack")
  assert.match(String(await S.startFor(null, ["gmail"], "Made_Up", {}, words)), /Gmail has no start "Made_Up"/)
  assert.equal(await S.startFor(null, ["gmail"], undefined, {}, words), null)
})
