// Connect: one app the task needs. The host opens the connect popup (Connections slice).
// Once the app is connected the card says so and loses its button (C2, 20 Nov: it stayed tappable after connecting).
// `another` (connections test, 23 Nov): the person wants a different account of an app already connected, or to switch.
// The card then names the accounts already there and offers Connect another account, and turns to Connected only once a
// new account shows up, never because an old one works.
// It reads Connections' list (read only, like AppLogo's lookup); the chat refreshes it after a Connect.
import { useRef } from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { useApi } from "@/lib/api"
import { AppLogo } from "../../app-logo"
import type { WidgetView } from "../../types"

type Conn = { id?: number; app: string; status: string; name?: string }
const same = (a: string, b: string) => a.toLowerCase().replace(/\s+/g, "") === b.toLowerCase().replace(/\s+/g, "")
/** Connected when Connections lists a working connection with the card's name (case and spaces ignored). */
export const isConnected = (list: Conn[] | undefined, app: string) => !!list?.some(c => c.status === "ok" && same(c.app, app))
/** The working accounts of an app, by connection id. Pure. */
export const accountsOf = (list: Conn[] | undefined, app: string) => (list ?? []).filter(c => c.status === "ok" && same(c.app, app))

const View: WidgetView<{ app: string; why?: string; another?: boolean }> = ({ props, act }) => {
  const conns = useApi<Conn[]>("connections")
  const mine = accountsOf(conns.data, props.app)
  // the accounts there when the card first showed: with `another`, only a new one makes it Connected
  const seen = useRef<Set<number> | null>(null)
  if (seen.current === null && conns.data) seen.current = new Set(mine.flatMap(c => (c.id === undefined ? [] : [c.id])))
  const added = mine.filter(c => c.id !== undefined && seen.current && !seen.current.has(c.id))
  const done = props.another ? added.length > 0 : mine.length > 0
  const title = done ? (props.another ? `${props.app}: ${(added.at(-1)?.name ?? "new account").replace(`${props.app} · `, "")}` : props.app) : props.another ? `Connect another ${props.app} account` : `Connect ${props.app}`
  return (
    <Card size="sm">
      <CardContent className="flex flex-row items-center gap-3">
        <AppLogo name={props.app} size={28} />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{title}</p>
          {props.why && <p className="text-muted-foreground">{props.why}</p>}
          {props.another && !done && mine.length > 0 && <p className="text-xs text-muted-foreground">Already connected: {mine.map(c => (c.name ?? c.app).replace(new RegExp(`^${c.app} · `), "")).join(", ")}</p>}
        </div>
        {done
          ? <span className="flex items-center gap-1 text-sm text-emerald-600 dark:text-emerald-400"><Check className="size-4" />Connected</span>
          : <Button size="sm" onClick={() => act("connect", { app: props.app, ...(props.another ? { another: true } : {}) })}>{props.another ? "Connect another" : "Connect"}</Button>}
      </CardContent>
    </Card>
  )
}
export default View
