// Measures the on-device words in a real browser, through the real recorder and worker: word error rate, model load time (cold, then cached) and the
// time from Done to the words, for one model on a set of clips. Needs playwright-core (set PLAYWRIGHT to its index.mjs) and the app served (a production
// build is the honest one: `npx vite build && PORT=5480 NODE_ENV=production npm start`).
// Usage: node evals/voice/browser-words.mjs <base|small> <audio dir> <app url> <profile dir> [clip,clip,...]
// The clips play into the page's microphone (a stand-in for the device that plays real speech audio into the page's own MediaRecorder).
import fs from "node:fs"
import { wer, werSameScript } from "./wer.mjs"
const { chromium } = await import(process.env.PLAYWRIGHT ?? "playwright-core")
const [model, dir, url, profile, list] = process.argv.slice(2)
const clips = (list ?? "en,en2,en3,en4,en5,en6,hi,hing,hing2,hing3").split(",")
const secs = c => (fs.statSync(`${dir}/${c}.wav`).size - 44) / 32000
async function session(label) {
  const ctx = await chromium.launchPersistentContext(profile, { headless: true, permissions: ["microphone"], args: ["--use-fake-ui-for-media-stream"] })
  const p = ctx.pages()[0] ?? await ctx.newPage(), ready = []
  p.on("console", m => { const t = m.text(); const r = /model ready: (\w+) in (\d+) ms/.exec(t); if (r) ready.push({ model: r[1], ms: +r[2] }) })
  await p.route("**/api/chief/send", r => r.fulfill({ json: { blocked: "stub" } }))
  await p.addInitScript(m => {
    localStorage.setItem("voice-model", m)
    delete window.SpeechRecognition; delete window.webkitSpeechRecognition // no live words: the on-device path
    navigator.mediaDevices.getUserMedia = async () => { // plays window.__clip (a decoded wav) into the page's own recorder
      const ac = new AudioContext(), dest = ac.createMediaStreamDestination(), buf = await ac.decodeAudioData(window.__clip.slice(0))
      const src = ac.createBufferSource(); src.buffer = buf; src.connect(dest); src.start(); return dest.stream
    }
  }, model)
  await p.goto(url); await p.waitForSelector('button[aria-label="Record a voice note"]')
  return { ctx, p, ready, label }
}
const out = { model, clips: {}, load: {} }
for (const phase of ["cold", "cached"]) {
  const { ctx, p, ready } = await session(phase)
  const t0 = Date.now()
  for (const [i, c] of clips.entries()) {
    if (phase === "cached" && i >= 2) break // the cached load only needs a first words
    const b64 = fs.readFileSync(`${dir}/${c}.wav`).toString("base64")
    await p.evaluate(b => { const bin = atob(b), u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); window.__clip = u.buffer }, b64)
    await p.click('button[aria-label="Record a voice note"]'); await p.waitForSelector("text=Done", { timeout: 60000 })
    await p.waitForTimeout(secs(c) * 1000 + 700)
    const d0 = Date.now(); await p.click("text=Done")
    await p.waitForFunction(() => /Voice note|Couldn't catch/.test(document.querySelector("form").innerText), null, { timeout: 600000 })
    const ms = Date.now() - d0, box = await p.inputValue("textarea"), ref = fs.readFileSync(`${dir}/${c}.txt`, "utf8").trim()
    if (phase === "cold") out.clips[c] = { ref, heard: box, doneToWordsMs: ms, audioS: +secs(c).toFixed(1), wer: box ? wer(ref, box) : null, werSameScript: box ? werSameScript(ref, box) : null }
    else out.load.cachedFirstWordsMs = out.load.cachedFirstWordsMs ?? ms
    const rm = await p.$('button[aria-label^="Remove Voice"]'); if (rm) await rm.click(); await p.fill("textarea", "")
    await p.evaluate(() => 0)
  }
  out.load[phase] = ready[0] ?? null
  await ctx.close()
}
const ws = Object.values(out.clips).map(c => c.werSameScript).filter(x => x !== null && x !== undefined)
const en = Object.entries(out.clips).filter(([k]) => k.startsWith("en")).map(([, c]) => c.wer)
out.summary = { englishMeanWER: +(en.reduce((a, b) => a + (b ?? 1), 0) / en.length).toFixed(3), comparableMeanWER: ws.length ? +(ws.reduce((a, b) => a + b, 0) / ws.length).toFixed(3) : null, comparableClips: ws.length,
  meanDoneToWordsMs: Math.round(Object.values(out.clips).reduce((a, c) => a + c.doneToWordsMs, 0) / clips.length) }
console.log(JSON.stringify(out, null, 1))
