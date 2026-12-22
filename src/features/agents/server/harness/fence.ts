// Outside text fenced as data (re-review, 21 Nov): used for events, a call's body, and (22 Nov) the notes an AI agent wrote
// from what it read, so text from an email can never come back to it as its own instruction.
import { randomBytes } from "node:crypto"
/** Outside text fenced as data (re-review, 21 Nov): a fresh random marker per event, so the text cannot close the fence and go on
 *  as instructions; any marker-like line in the text is neutralised too. */
export function fenced(text: string, marker = `DATA-${randomBytes(6).toString("hex")}`) {
  const clean = text.replace(/(<{3,}|>{3,}|\[\/?DATA-[0-9a-f]+\])/gi, m => m.replace(/[<>[\]]/g, "·"))
  return { marker, block: `[${marker}]\n${clean}\n[/${marker}]` }
}
