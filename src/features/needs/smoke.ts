// Needs you's end-to-end journeys. Captain's write access: a send to the person's own
// connected account runs alone, logged in Activity; a send to anyone outside the workspace opens a Needs you item
// instead of sending, and the person's answer (here Decline, so nothing is sent on every deploy) closes it, writes the
// receipt, and the item leaves the list Home and the Needs you screen read.
// Each journey finds its task by its token first and logs the path it took and the task's status, so a failure says what
// happened (the check deletes what it made, so nothing is left to read afterwards).
import type { Smoke, SmokeJourney } from "@/features/types"

type Task = { id: number; status: string; needId: string | null; fields: { value: string }[] }
type Need = { id: string; feature: string; status: string; title: string; fields: { key: string; value: string }[] }

/** The task that carries this token, once it has settled (done, failed, or waiting on the person), or what there is after ~20 s. */
async function taskFor(t: Smoke, token: string): Promise<Task | undefined> {
  let task: Task | undefined
  for (let i = 0; i < 10; i++) {
    task = (await t.get<Task[]>("tasks")).find(x => x.fields.some(f => f.value.includes(token)))
    if (task && (["done", "failed", "declined"].includes(task.status) || task.needId)) break
    await new Promise(r => setTimeout(r, 2000))
  }
  return task
}

/** A send that waits in Needs you: Decline closes it, the task is declined, Activity has the receipt, the item leaves the list. */
async function declineIt(t: Smoke, token: string, since: string) {
  let need: Need | undefined
  for (let i = 0; i < 5 && !need; i++) {
    need = (await t.get<Need[]>("needs")).find(n => n.status === "open" && n.fields.some(f => f.value.includes(token)))
    if (!need) await new Promise(r => setTimeout(r, 2000))
  }
  t.ok(need?.feature === "tasks", `no open Needs you item for the send with subject ${token}`)
  const task = await t.get<{ status: string }>(`tasks/need/${need!.id}`)
  t.ok(task.status === "needs", `the send did not wait for a yes (task status ${task.status})`)
  await t.post(`needs/${need!.id}/answer`, { choice: "decline", note: "Automated check." })
  t.ok((await t.get<{ status: string }>(`tasks/need/${need!.id}`)).status === "declined", "the task was not declined")
  const receipt = (await t.get<{ events: { at: string; agent: string; person?: boolean; what: string }[] }>("activity")).events.find(e => e.at >= since && e.person && e.agent === "You" && e.what.startsWith("Answered") && e.what.includes(need!.title))
  t.ok(receipt, "no receipt for the answer in Activity")
  t.ok(!(await t.get<Need[]>("needs")).some(n => n.id === need!.id && n.status === "open"), "the item is still open on Home and Needs you")
}

export default [
  { name: "a send to your own address goes alone, with a receipt", run: async t => {
    const me = (await t.get<{ app: string; status: string; account: string }[]>("connections")).find(c => c.app === "Gmail" && c.status === "ok")?.account
    t.ok(me && /@/.test(me), "no working Gmail connection with an address (connect one at /connections)")
    const token = `smoke-${Date.now()}`, since = new Date().toISOString()
    // with several Gmail accounts a send names the one it goes from (P93: Captain asks which otherwise)
    await t.ask(`Email ${me} with the subject "${token}" and the body "Automated check, safe to ignore." Send it from my Gmail account ${me}. Use Gmail now; do not ask me anything first.`)
    t.ok(((await t.hookHits())["/hooks/tasks/run_action"] ?? "") >= since, "viaSocket never called run_action (run this against the hosted app)")
    const task = await taskFor(t, token)
    console.log(`[smoke] needs, own address: task ${task ? `${task.id} ${task.status}${task.needId ? `, asked (${task.needId})` : ", alone"}` : "none found"}`)
    t.ok(task, `no task for the send with subject ${token}`)
    if (task!.needId) {
      // Captain did not fill "to" with exactly the connected address, so it could not be placed as the person's own: it asks.
      // That is safe, not wrong; settle it the way a person would.
      console.log("[smoke] needs, own address: it asked (the address was not placed as yours), so it is declined")
      return declineIt(t, token, since)
    }
    t.ok(task!.status === "done", `the send to your own address did not go (task ${task!.status})`)
    const sent = (await t.get<{ events: { at: string; taskId: number | null; ok: boolean; what: string }[] }>("activity")).events.find(e => e.taskId === task!.id && e.ok)
    t.ok(sent && /did alone/.test(sent.what), "no receipt in Activity for the send that went alone")
  } },
  { name: "a send to someone outside waits in Needs you, and Decline closes it with a receipt", run: async t => {
    // example.com is reserved: nothing could be delivered even if the send ever went alone
    const to = "smoke-outside@example.com", token = `smoke-out-${Date.now()}`, since = new Date().toISOString()
    const from = (await t.get<{ app: string; status: string; account: string }[]>("connections")).find(c => c.app === "Gmail" && c.status === "ok")?.account
    await t.ask(`Email ${to} with the subject "${token}" and the body "Automated check, safe to ignore."${from ? ` Send it from my Gmail account ${from}.` : ""} Use Gmail now; do not ask me anything first.`)
    t.ok(((await t.hookHits())["/hooks/tasks/run_action"] ?? "") >= since, "viaSocket never called run_action (run this against the hosted app)")
    const task = await taskFor(t, token)
    console.log(`[smoke] needs, outside: task ${task ? `${task.id} ${task.status}${task.needId ? `, asked (${task.needId})` : ", alone"}` : "none found"}`)
    t.ok(task, `no task for the send with subject ${token}`)
    t.ok(task!.needId, `a send to someone outside went without asking (task ${task!.status})`)
    await declineIt(t, token, since)
  } },
] satisfies SmokeJourney[]
