// "Tell me on Slack" is a direct message to the person (D410, 10 Dec). Bench D01 on v441 ("When a card moves to Done on
// my Trello board, tell me on Slack.") got a card asking which Slack channel, and the bench could pick none. Now the card's
// "Send to" is fixed to a direct message off the card, the channel list goes, and the card asks which Slack user they are.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "automations-slack-dm-"))
const { migrate } = await import("@/server/db")
const { MIGRATIONS } = await import("./store")
migrate("automations", MIGRATIONS)
const { dmCard, ownUser, slackToMe, fieldsFor, applyAnswers, unanswered } = await import("./setup")
const { withFixed } = await import("./system")
const { fillSetup } = await import("../fill")
type F = import("./design").Field
type Card = import("./setup").SetupCard

// Slack's Send_Message as fieldsOf flattens it (read 20 Nov; setup.test.ts has the same)
const SEND: F[] = [
  { key: "destination.messageto", label: "Send to", type: "dropdown", required: false, options: [{ label: "Channel", value: "channel" }, { label: "User (direct message)", value: "user" }] },
  { key: "destination.channel_id", label: "Channel", type: "multiselect", required: false, fromAccount: true, when: "context?.inputData?.destination?.messageto === 'channel'", requiredIfShown: true },
  { key: "destination.userId", label: "User", type: "multiselect", required: false, fromAccount: true, when: "context?.inputData?.destination?.messageto === 'user'", requiredIfShown: true },
  { key: "markdown_content", label: "With message", type: "markdown", required: false, when: "context?.inputData?.destination?.channel_id", requiredIfShown: true },
] as F[]
const D01 = "When a card moves to Done on my Trello board, tell me on Slack. When a Trello card moves to the Done list, send you a Slack message with the card name."

// the card as the designer made it for D01: "Send to" suggested as a channel, then the channel list
const channelCard = (): Card => ({
  step: "tell_me", app: "slack", appName: "Slack", key: "Send_Message", kind: "action", say: "Tell you on Slack", account: "pat.lee@example.com",
  fields: fieldsFor("slack", SEND, ["destination.channel_id"], { "destination.messageto": "channel" }, { choices: {} }, false, D01,
    [{ key: "destination.messageto", block: "choice" }, { key: "destination.channel_id", block: "pick", label: "Which Slack channel?" }], true),
})

test("the words: a Slack message to the person, never when a channel is named", () => {
  for (const w of [D01, "tell me the time on Slack", "Send you a Slack message with the deal name", "DM me the summary", "Slack me when it fails",
    "let me know on Slack", "post a Slack message to you with the total", "notify you in Slack", "Send the person a Slack message with the card name"]) assert.equal(slackToMe(w), true, w)
  for (const w of ["post it in #wins", "tell me on Slack and post the card in #wins", "post it in the sales channel and tell me on Slack",
    "email me the summary", "send the client a Slack message", "post the new lead on Slack", "DM the user who submitted it on Slack"]) assert.equal(slackToMe(w), false, w)
})

test("D01's card: no Send to and no channel, only which Slack user they are; the direct message is fixed off the card", () => {
  const before = channelCard()
  assert.deepEqual(before.fields.map(f => f.key).sort(), ["destination.channel_id", "destination.messageto"], "as the bench met it")
  const dm = dmCard(before, SEND, D01)!
  assert.ok(dm, "a Slack message to the person")
  assert.deepEqual(dm.card.fields.map(f => f.key), ["destination.userId"])
  const user = dm.card.fields[0]
  assert.equal(user.label, "Which Slack user are you?")
  assert.equal(user.required, true)
  assert.equal(user.when, undefined, "shown at once: the choice it waited on is fixed")
  assert.equal(user.fromAccount, true)
  assert.deepEqual(dm.fixed, { "destination.messageto": { value: "user", label: "User (direct message)" } })
  assert.equal(dm.user, "destination.userId")
  assert.deepEqual(dm.card.given, { "destination.messageto": "user" }, "the screen reads the user list with it")
  assert.deepEqual(before.fields.map(f => f.key).sort(), ["destination.channel_id", "destination.messageto"], "the card it was given is not changed in place")
})

test("left alone: a named channel, another app, a start, an action with no Send to", () => {
  assert.equal(dmCard(channelCard(), SEND, "tell me on Slack and post the card in #wins"), null)
  assert.equal(dmCard({ ...channelCard(), app: "gmail" }, SEND, D01), null)
  assert.equal(dmCard({ ...channelCard(), kind: "event" }, SEND, D01), null)
  assert.equal(dmCard(channelCard(), SEND.filter(f => !f.key.endsWith("messageto")), D01), null)
  assert.equal(dmCard(channelCard(), SEND.filter(f => !f.key.endsWith("userId")), D01), null)
})

test("a field shown for a direct message stays with no condition; one shown for a channel goes", () => {
  const card = channelCard()
  card.fields.push({ key: "as_user", label: "Send as me", kind: "choice", required: false, fromAccount: false, needs: [], when: "context?.inputData?.destination?.messageto === 'user'" },
    { key: "thread", label: "Thread", kind: "text", required: false, fromAccount: false, needs: [], when: "context?.inputData?.destination?.messageto === 'channel'" })
  const dm = dmCard(card, SEND, D01)!
  assert.deepEqual(dm.card.fields.map(f => f.key), ["as_user", "destination.userId"])
  assert.equal(dm.card.fields[0].when, undefined)
})

test("their own Slack user is suggested only when one entry alone matches their account", () => {
  const users = [{ label: "Pat Lee", value: "U1" }, { label: "Sam Roy", value: "U2" }, { label: "Patrick Lane", value: "U3" }]
  assert.deepEqual(ownUser(users, "pat.lee@example.com"), { label: "Pat Lee", value: "U1" }, "pat and lee: only Pat Lee has a word of it")
  assert.deepEqual(ownUser([{ label: "Pat (pat.lee@example.com)", value: "U9" }, ...users], "pat.lee@example.com"), { label: "Pat (pat.lee@example.com)", value: "U9" }, "the whole address wins")
  assert.equal(ownUser([{ label: "Sam Roy", value: "U2" }, { label: "Sam Hill", value: "U4" }], "sam@example.com"), null, "two Sams: no guess")
  assert.equal(ownUser([{ label: "Sam Roy", value: "U2" }], "sam@example.com"), null, "one word of the address is not a full name")
  assert.equal(ownUser([{ label: "Pat Lee", value: "U1" }, { label: "Patricia Lee", value: "U5" }], "pat@example.com"), null, "a coworker sharing a word is never suggested")
  assert.deepEqual(ownUser([{ label: "Pat Lee", value: "U1" }], "Pat Lee"), { label: "Pat Lee", value: "U1" }, "an account that is a full name")
  // their own entry shares no word with the address (a handle, a nickname): no suggestion, the person picks
  assert.equal(ownUser([{ label: "Rex (rex_handle)", value: "U7" }, { label: "Jo Park", value: "U8" }], "jo.park.consulting@example.com"), null, "own entry shares no word with the address, and a coworker shares some")
  assert.equal(ownUser([{ label: "The Boss", value: "U6" }, { label: "Lee Ann", value: "U7" }], "pat.lee@example.com"), null, "a coworker with one word of it")
  assert.equal(ownUser(users, null), null)
  assert.equal(ownUser(users, "zed@example.com"), null)
  assert.equal(ownUser([], "pat.lee@example.com"), null)
})

test("their answer and the fixed choice reach the plan as a direct message, and nothing is left to ask", () => {
  const dm = dmCard(channelCard(), SEND, D01)!
  const setup = { cards: [dm.card], answers: { 0: { "destination.userId": { value: ["U1"], label: "Pat Lee" } } },
    fixed: [{ step: "tell_me", app: "slack", appName: "Slack", key: "Send_Message", kind: "action" as const, answers: dm.fixed }] }
  const plan = { starts: [{ type: "event", app: "trello", event: "Card_Moved" }], steps: [{ type: "action", name: "tell_me", app: "slack", action: "Send_Message", fields: { markdown_content: { text: "Done: {event.card.name}" } } as Record<string, unknown> }] }
  applyAnswers(plan, withFixed(setup))
  assert.deepEqual(plan.steps[0].fields["destination.messageto"], { fixed: "user" })
  assert.deepEqual(plan.steps[0].fields["destination.userId"], { fixed: '["U1"]', json: true })
  assert.equal(plan.steps[0].fields["destination.channel_id"], undefined)
  assert.deepEqual(unanswered(plan, () => SEND, withFixed(setup)), [], "no channel is asked for a direct message")
})

test("the bench's filler skips a field shown only for another choice, and reads lists with the card's given values", async () => {
  const dm = dmCard(channelCard(), SEND, D01)!
  // the card as a person sees it, plus a channel list that a "Send to: user" card would hide
  const card = { ...dm.card, fields: [...dm.card.fields, { key: "destination.channel_id", label: "Channel", kind: "multi", required: true, fromAccount: true, needs: [], when: "context?.inputData?.destination?.messageto === 'channel'" }] }
  const posts: { path: string; body: Record<string, unknown> }[] = [], fails: string[] = []
  const t = {
    get: async () => ({ state: "asking", setup: { cards: [card], answers: null } }),
    post: async (p: string, body: Record<string, unknown>) => { posts.push({ path: p, body }); return { options: [{ label: "Pat Lee", value: "U1" }] } },
    ok: (cond: boolean, why: string) => { if (!cond) fails.push(why) },
  }
  assert.equal(await fillSetup(t as never, "draft-x"), true)
  assert.deepEqual(fails, [], "no channel asked of a direct message")
  const asked = posts.filter(p => p.path === "automations/options")
  assert.deepEqual(asked.map(p => p.body.field), ["destination.userId"], "the hidden channel list is never read")
  assert.equal((asked[0].body.chosen as Record<string, unknown>)["destination.messageto"], "user", "the list is read with the fixed choice")
  const sent = posts.find(p => p.path.endsWith("/setup"))!.body.answers as Record<string, Record<string, unknown>>
  assert.deepEqual(Object.keys(sent["0"]), ["destination.userId"])
})
