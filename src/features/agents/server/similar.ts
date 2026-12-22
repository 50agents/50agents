// Build on what exists: before a new agent is planned, the agents and apps that may already do the
// job, so Captain offers to change one first. Plain word overlap on name, job and steps, plus shared apps: cheap, no AI
// call, and a miss only means Captain plans a new one as before.
const STOP = new Set("a an and the of to for from with into onto every each my our your their its this that these those me us them it is are be by on in at or as when then than what which who will would can could should send sends make makes get gets keep keeps check checks daily weekly morning evening".split(" "))
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => w.replace(/(ies|es|s|e)$/, "")))

export type Candidate = { id: string; name: string; job: string; kind: string; apps: string[] }
export type Match = Candidate & { why: string }

/** The existing agents and apps (at most 3, best first) that look like they already do nearly the same job. Only name and
 *  job count (steps share common words with almost anything), and the apps must be the same set when both name apps: a summary
 *  sent to Slack is not the Gmail summary (testers 1 and 2, 21 Nov: "Add to it or make a new one?" for plainly new asks). */
export function similarTo(plan: { name?: string; job?: string; steps?: string[]; apps?: string[] }, all: Candidate[]): Match[] {
  const want = words([plan.name, plan.job].filter(Boolean).join(" "))
  const apps = new Set((plan.apps ?? []).map(a => a.toLowerCase()))
  if (!want.size) return []
  const sameSet = (c: Candidate) => { const theirs = new Set(c.apps.map(a => a.toLowerCase())); return theirs.size === apps.size && [...apps].every(a => theirs.has(a)) }
  return all.map(c => {
    const have = words(`${c.name} ${c.job}`), shared = [...want].filter(w => have.has(w))
    const score = (shared.length / want.size + shared.length / Math.max(1, have.size)) / 2 // both descriptions mostly shared
    return { c, shared, score }
  // nearly the same job: three shared words that are at least half of each description on average, and the same apps when both name apps
  }).filter(x => x.shared.length >= 3 && x.score >= 0.5 && (!apps.size || !x.c.apps.length || sameSet(x.c)))
    .sort((a, b) => b.score - a.score).slice(0, 3)
    .map(({ c, shared }) => ({ ...c, why: `both: ${shared.slice(0, 4).join(", ")}${c.apps.length ? `; apps: ${c.apps.join(", ")}` : ""}` }))
}
