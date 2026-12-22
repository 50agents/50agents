// An agent's face, apart from parts.tsx so it loads without the widget kit (and a test can draw it).
import { Face, type Mood, type MKind } from "@/face"
import type { AgentCard, KindScreens } from "./parts"

type OwnFace = NonNullable<KindScreens["Face"]>
let faceOfKind: (kind: string) => OwnFace | undefined = () => undefined
/** client.tsx hands over the kinds' own faces once it has loaded them (here, a glob would import the kinds in a cycle). */
export const setKindFaces = (fn: (kind: string) => OwnFace | undefined) => { faceOfKind = fn }
/** An agent's face: its crew member drawn in its kind's silhouette, or the kind's own face when it has one (an app: its crew). */
export function AgentFace({ a, size = 24, mood }: { a: { crew: string; face: MKind; name: string; kind?: string }; size?: number; mood?: Mood }) {
  const Own = a.kind ? faceOfKind(a.kind) : undefined
  if (Own) return <Own a={a as AgentCard} size={size} mood={mood} />
  return <Face m={{ id: a.crew, name: a.name, kind: a.face }} size={size} mood={mood} />
}
