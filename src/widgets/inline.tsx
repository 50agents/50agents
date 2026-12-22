// Short markdown inside a line: **bold**, [links](https://…), bare links, `code`. Used by messages and table cells.
import { Fragment, type ReactNode } from "react"

const TOKENS = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s)<>]+[^\s)<>.,;:!?])|`([^`]+)`/g
export function inline(s: string): ReactNode {
  const out: ReactNode[] = []
  let at = 0
  for (const m of s.matchAll(TOKENS)) {
    out.push(s.slice(at, m.index))
    const link = m[3] || m[4]
    out.push(m[1] ? <b key={m.index} className="font-semibold">{m[1]}</b>
      : link ? <a key={m.index} href={link} target="_blank" rel="noreferrer" className="underline underline-offset-2">{m[2] || new URL(link).hostname.replace(/^www\./, "")}</a>
      : <code key={m.index} className="rounded bg-muted px-1 py-0.5 text-[0.85em]">{m[5]}</code>)
    at = m.index! + m[0].length
  }
  out.push(s.slice(at))
  return <>{out.map((x, i) => <Fragment key={i}>{x}</Fragment>)}</>
}
