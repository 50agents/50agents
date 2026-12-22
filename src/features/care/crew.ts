// Care is one agent, three crew members standing together: Watch, Mend and Grow. Shared by the screen and the server
// (no imports, so a screen may use it). Faces are members of the website's crew (src/face.tsx).
export const CARE = "Care"
export const CREW = [
  // Care's own faces (white, red outline, a red cross; Mend is a plus), so Care reads at a glance anywhere (C8)
  { id: "care-watch", name: "Watch", kind: "flow" as const, job: "Checks agents, apps and runs every 5 minutes" },
  { id: "care-mend", name: "Mend", kind: "ai" as const, job: "Fixes what fails, or asks you" },
  { id: "care-grow", name: "Grow", kind: "ai" as const, job: "Suggests one change at a time" },
]
export const CREW_IDS = CREW.map(m => m.id)
