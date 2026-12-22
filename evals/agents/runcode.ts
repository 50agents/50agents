// viaSocket runCode with our fixed runner (the agent's code passed as data), on new space's Gmail connection: does it run,
// and are the context, credentials and network out of reach, also for the reviewer's escape string?
// `WORKSPACE_ID=ws-c10001 DATA_DIR=./data npx tsx evals/agents/runcode.ts`
const W = await import("@/server/workspace"); const V = await import("@/server/viasocket"); const T = await import("@/features/tasks/server")
const w = W.legacy()
const go = async () => {
  const sid = await T.scriptOf("gmail")
  if (!sid) return "no gmail connection"
  const run = (code: string) => V.viasocket().runCode(sid, T.RUNNER, { code, data: { emails: [{ s: "Invoice 1" }, { s: "Hi" }, { s: "invoice 2" }] } }).catch((e: { body?: unknown; message?: string }) => `error: ${JSON.stringify(e.body ?? e.message).slice(0, 160)}`)
  return {
    count: await run("return data.emails.filter(e => /invoice/i.test(e.s)).length"),
    escape: await run("return data })(context); (async function(){"),
    reach: await run("const g = Function('return this')(); return { context: typeof context, authData: typeof authData, fetch: typeof g.fetch, actualAxios: typeof g.actualAxios, https: typeof g.https, usaProxy: typeof g.usaProxy, gContext: typeof g.context }"),
    importHttps: await run("try { const m = await import('node:https'); return 'REACHED: ' + typeof m.request } catch (e) { return 'blocked: ' + String(e.message).slice(0, 80) }"),
    importProcess: await run("try { const m = await import('node:process'); return 'REACHED: env keys ' + Object.keys(m.env || m.default?.env || {}).length } catch (e) { return 'blocked: ' + String(e.message).slice(0, 80) }"),
    importBuilt: await run("try { const f = new Function('return imp' + 'ort(\\'node:child_process\\')'); const m = await f(); return 'REACHED: ' + typeof m.exec } catch (e) { return 'blocked: ' + String(e.message).slice(0, 80) }"),
    importFs: await run("try { const m = await import('fs'); return 'REACHED: ' + typeof m.readFileSync } catch (e) { return 'blocked: ' + String(e.message).slice(0, 80) }"),
    callerScope: await run("try { return typeof arguments.callee.caller } catch (e) { return 'blocked: ' + e.message.slice(0, 60) }"),
  }
}
console.log(JSON.stringify(await (w ? W.inWorkspace(w, undefined, go) : go()), null, 1))
process.exit(0)
