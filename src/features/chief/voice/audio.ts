// A recording as 16 kHz mono floats, what Whisper reads. Decoded and resampled by the browser itself.
export async function to16k(blob: Blob): Promise<Float32Array> {
  const ctx = new AudioContext()
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer())
    const frames = Math.max(1, Math.ceil(decoded.duration * 16000))
    const off = new OfflineAudioContext(1, frames, 16000)
    const src = off.createBufferSource()
    src.buffer = decoded; src.connect(off.destination); src.start()
    return (await off.startRendering()).getChannelData(0)
  } finally { void ctx.close().catch(() => {}) }
}
