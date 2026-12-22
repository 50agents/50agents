// The 50agents wordmark, as on 50agents.com: Schibsted Grotesk 800, the 0 is a crew member picked at
// random on each load (never a browser agent). Owned by the maintainers.
import { useState } from "react"
import { CREW, crewFace } from "@/face"

const POOL = ["lead", ...CREW.filter(id => !["scout", "pilot"].includes(id))]

export function Wordmark({ size = 22 }: { size?: number }) {
  const [id] = useState(() => POOL[Math.floor(Math.random() * POOL.length)])
  return (
    <span className="inline-flex flex-col items-start leading-none text-foreground" aria-label="50agents">
      <span className="inline-flex items-center whitespace-nowrap font-extrabold tracking-[-0.045em]" style={{ fontSize: size }}>
        5<span className="mx-[0.02em] inline-flex leading-none" dangerouslySetInnerHTML={{ __html: crewFace(id, size * 0.92) }} />agents
      </span>
    </span>
  )
}
