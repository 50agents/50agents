// Chief in build mode ("add a construction hat on chief when in build mode"; D201): the shared Face's hat.
import { Face, LEAD, type Mood } from "@/face"

export const BuilderFace = ({ size = 28, mood }: { size?: number; mood?: Mood }) => <Face m={LEAD} size={size} mood={mood} hat />
