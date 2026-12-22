// P118 screen check (C2t). Paste this whole snippet into the browser pane's javascript tool on a LOCAL run.
// How to run:
//   1. Start the preview (the 50agents-captain-c2step-like config) with WORKSPACE_ID=ws-c10001 on its own port.
//   2. Open /chief/chief-test<anything> (a new chief- id, so the chat is empty).
//   3. Run this snippet. It must return { ok: true, sends }.
// It spends nothing: the server skips a step when the person has not written since the server started, so no run starts.
// What it does: records calls to chief/send, fires the built event for a build tapped in this chat, then leaves the chat
// (as a draft automation's plan view does) and waits 2.5 s. The chat's unmount cleanup must still send the step.
// The event name is BUILT in src/features/chief/start.ts ("50agents:built").
(async () => {
  const sends = []
  const real = window.fetch
  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : input.url
      if (String(url).includes("chief/send")) sends.push(init && init.body ? String(init.body) : "")
    } catch {}
    return real.apply(this, arguments)
  }
  try {
    dispatchEvent(new CustomEvent("50agents:built", { detail: { name: "Test C2t", path: "/agents/x", from: location.pathname } }))
    history.pushState({}, "", "/agents")
    dispatchEvent(new PopStateEvent("popstate"))
    await new Promise(r => setTimeout(r, 2500))
  } finally { window.fetch = real }
  return { ok: sends.some(s => s.includes("[carry on] A plan was built.")), sends }
})()
