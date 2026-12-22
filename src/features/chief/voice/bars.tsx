// A live waveform drawn from our own recorder's analyser (X6): scrolling bars, newest on the right, in the text colour.
// The same look as ElevenLabs UI's `live-waveform` (MIT, github.com/elevenlabs/ui), drawn here from the one stream
// `use-voice-box.ts` already opened: one microphone, one recorder (their component opens a second microphone of its own).
import { useEffect, useRef } from "react"

const BAR = 3, GAP = 2, EVERY_MS = 45

export function Bars({ analyser, className }: { analyser: AnalyserNode | null; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    const history: number[] = []
    const buf = analyser ? new Uint8Array(analyser.fftSize) : null
    let raf = 0, last = 0
    const draw = (now: number) => {
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth, h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr) }
      const slots = Math.max(1, Math.floor((w + GAP) / (BAR + GAP)))
      if (now - last >= EVERY_MS) {
        last = now
        let level = 0
        if (analyser && buf) {
          analyser.getByteTimeDomainData(buf)
          let sum = 0
          for (const v of buf) sum += ((v - 128) / 128) ** 2
          level = Math.min(1, Math.sqrt(sum / buf.length) * 4)
        }
        history.push(level)
        if (history.length > slots) history.splice(0, history.length - slots)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = getComputedStyle(canvas).color
      const mid = h / 2
      for (let i = 0; i < slots; i++) {
        const level = history[history.length - slots + i] ?? 0 // not yet spoken: a quiet dot
        const bh = Math.max(BAR, level * h)
        ctx.globalAlpha = history[history.length - slots + i] === undefined ? 0.2 : 0.35 + 0.65 * Math.min(1, level * 1.5)
        ctx.beginPath()
        ctx.roundRect(i * (BAR + GAP), mid - bh / 2, BAR, bh, BAR / 2)
        ctx.fill()
      }
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [analyser])
  return <canvas ref={ref} aria-hidden className={className} />
}
