// The quiet background fetch of the on-device model (D385: no visible download, ever). For a model and a browser condition: when the page's idle fetch starts,
// what it downloads and how long it takes, whether anything on screen changes, and what the main thread felt (long tasks). Needs playwright-core (PLAYWRIGHT) and the
// production build served. Usage: node evals/voice/prefetch-check.mjs <base|small> <app url> <profile dir> <works|nospeech|failedbefore|saveData|3g|phone>  (works: a desktop whose own live words work: nothing is fetched; nospeech and failedbefore: it is fetched)
const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core")
const [model, url, profile, cond = "nospeech"] = process.argv.slice(2)
const phone = cond === "phone"
const ctx = await chromium.launchPersistentContext(profile, { headless: true, viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: phone, hasTouch: phone,
  userAgent: phone ? "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" : undefined })
const p = ctx.pages()[0] ?? await ctx.newPage()
await p.addInitScript(([m, c]) => {
  localStorage.setItem("voice-model", m)
  if (c === "nospeech" || c === "saveData" || c === "3g" || c === "phone") { delete window.SpeechRecognition; delete window.webkitSpeechRecognition }
  if (c === "failedbefore") localStorage.setItem("voice-live-failed", "1")
  if (c === "saveData" || c === "3g") Object.defineProperty(navigator, "connection", { value: { saveData: c === "saveData", effectiveType: c === "3g" ? "3g" : "4g" } })
  window.__long = []; try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ["longtask"] }) } catch {}
}, [model, cond])
const hub = []; let t0 = 0
p.on("response", async r => { if (/huggingface\.co|hf\.co|xethub|cas-bridge/.test(r.url())) hub.push({ at: Date.now() - t0, url: r.url().split("/").slice(-2).join("/").slice(0, 60), status: r.status() }) })
t0 = Date.now(); await p.goto(url); await p.waitForSelector('button[aria-label="Record a voice note"]'); await p.waitForTimeout(1000)
const textAtLoad = await p.innerText("body")
const fetches = cond === "nospeech" || cond === "failedbefore"
const wait = fetches ? 240000 : 20000, t1 = Date.now()
let cached = [], completeAt = null
while (Date.now() - t1 < wait) {
  cached = await p.evaluate(async () => { const c = await caches.open("transformers-cache"); return (await c.keys()).map(r => r.url.split("/").slice(-2).join("/")) })
  if (fetches && cached.some(u => u.includes("decoder_model_merged")) && cached.some(u => u.includes("encoder_model")) && cached.length >= 7) { completeAt = Date.now() - t0; break }
  await new Promise(r => setTimeout(r, 1500))
}
const textAfter = await p.innerText("body")
const sizes = await p.evaluate(async () => { const c = await caches.open("transformers-cache"); let n = 0; for (const r of await c.keys()) n += (await (await c.match(r)).blob()).size; return n })
const longTasks = await p.evaluate(() => window.__long)
console.log(JSON.stringify({ model, cond, firstHubRequestMs: hub[0]?.at ?? null, requests: hub.length, cachedFiles: cached.length, cachedMB: +(sizes / 1048576).toFixed(1), allCachedAtMs: completeAt,
  screenChanged: textAtLoad !== textAfter, screenDiff: textAtLoad === textAfter ? [] : [...new Set(textAfter.split("\n"))].filter(l => !textAtLoad.split("\n").includes(l)).slice(0, 5).concat(["--"], [...new Set(textAtLoad.split("\n"))].filter(l => !textAfter.split("\n").includes(l)).slice(0, 5)), longTasksMs: longTasks, maxLongTaskMs: Math.max(0, ...longTasks) }))
await ctx.close()
