// Back goes to the previous in-app screen, or to the fallback when the person came straight to a screen.
import { test } from "node:test"
import assert from "node:assert/strict"

// a minimal browser: history with state and a back that pops
const stack: { state: unknown; url: string }[] = [{ state: null, url: "/tasks/42" }]
let at = 0
const g = globalThis as Record<string, unknown>
g.addEventListener = () => {}
g.location = { get pathname() { return stack[at].url.split("?")[0] }, get search() { const q = stack[at].url.split("?")[1]; return q ? `?${q}` : "" } }
g.history = {
  get state() { return stack[at].state },
  pushState(state: unknown, _: string, url: string) { stack.splice(at + 1); stack.push({ state, url }); at++ },
  replaceState(state: unknown, _: string, url: string) { stack[at] = { state, url } },
  back() { at = Math.max(0, at - 1) },
}

test("back from a screen opened directly goes to the fallback, then back follows real history", async () => {
  const { back, go, replace } = await import("./router")
  back("/tasks")
  assert.equal(stack[at].url, "/tasks")
  go("/tasks/7")
  replace("/tasks/7?tab=log")
  back("/tasks")
  assert.equal(stack[at].url, "/tasks")
  assert.equal(at, 0)
})
