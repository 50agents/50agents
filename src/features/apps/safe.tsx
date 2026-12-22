// One bad block must not take the page down: the same catcher as widgets, quiet, and it logs nothing about the person.
import { Component, type ReactNode } from "react"

export const BlockFallback = () => <p className="text-sm text-muted-foreground italic">This part could not be shown.</p>

export class BlockSafe extends Component<{ children: ReactNode }, { bad: boolean }> {
  state = { bad: false }
  static getDerivedStateFromError() { return { bad: true } }
  render() { return this.state.bad ? <BlockFallback /> : this.props.children }
}
