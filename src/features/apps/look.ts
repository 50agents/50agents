// An app's look (apps B5, D372, D376): the only place a colour hex lives for it. The product has no accent; an app gets one only
// when the person asks. Pure, no React: `lookVars` turns a theme into the CSS variables the app page sets on its own container
// (never the shell, never Captain's cards). No theme gives no variables, so an app with none draws exactly as it always did.

/** The eight accents a person can pick, by name (not free hex: the model stays reliable and every one passes AA). `hex` is the
 *  accent as a button fill and as text on white; `onHex` is the text on that fill. Both pairs hold 4.5:1 or more (tested). */
export const ACCENTS = [
  { name: "Ink blue", hex: "#1D4ED8", onHex: "#FFFFFF" },
  { name: "Forest", hex: "#166534", onHex: "#FFFFFF" },
  { name: "Plum", hex: "#7E22CE", onHex: "#FFFFFF" },
  { name: "Rust", hex: "#B03A0E", onHex: "#FFFFFF" },
  { name: "Teal", hex: "#0F766E", onHex: "#FFFFFF" },
  { name: "Slate", hex: "#475569", onHex: "#FFFFFF" },
  { name: "Berry", hex: "#BE185D", onHex: "#FFFFFF" },
  { name: "Amber", hex: "#92400E", onHex: "#FFFFFF" },
] as const
export type AccentName = (typeof ACCENTS)[number]["name"]
export const ACCENT_NAMES: string[] = ACCENTS.map(a => a.name)
export const DENSITIES = ["compact", "normal", "roomy"] as const
export type Density = (typeof DENSITIES)[number]
export const CORNERS = ["sharp", "normal", "round"] as const
export type Corners = (typeof CORNERS)[number]
/** An app's look. Every key optional; a key left out is the product's own. */
export type Theme = { accent?: AccentName; density?: Density; corners?: Corners }
export const THEME_KEYS = ["accent", "density", "corners"] as const

/** The names in a sentence: "a, b or c". */
export const orList = (xs: readonly string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`)

/** The WCAG contrast ratio of two #rrggbb colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
    if (!m) throw new Error(`"${hex}" is not a #rrggbb colour.`)
    const [r, g, bl] = [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** The accent called `name` (any case), or undefined. */
export const accentOf = (name: unknown) => ACCENTS.find(a => a.name.toLowerCase() === String(name ?? "").trim().toLowerCase())

/** Radius for each corners choice; "normal" is the product's own (index.css), so it sets nothing. */
const RADIUS: Record<string, string> = { sharp: "0.25rem", round: "1rem" }
/** The spacing multiplier for each density; "normal" is 1 and sets nothing. */
const GAP: Record<string, string> = { compact: "0.75", roomy: "1.25" }

/** The CSS variables for a theme, to set as an inline style on the app page's own container. An empty or missing theme, and
 *  anything unknown, gives none: the product look. `--app-gap` is the spacing multiplier the app's block stack gap and its
 *  Cards, Numbers and Table paddings read (`PAD` below, with a fallback of 1). */
export function lookVars(theme: unknown): Record<string, string> {
  const t = (theme && typeof theme === "object" && !Array.isArray(theme) ? theme : {}) as Record<string, unknown>
  const out: Record<string, string> = {}
  const a = accentOf(t.accent)
  if (a) { out["--primary"] = a.hex; out["--primary-foreground"] = a.onHex; out["--ring"] = a.hex }
  if (typeof t.corners === "string" && RADIUS[t.corners]) out["--radius"] = RADIUS[t.corners]
  if (typeof t.density === "string" && GAP[t.density]) out["--app-gap"] = GAP[t.density]
  return out
}

/** Spacing that follows the density: the usual rem value times `--app-gap` (1 when the app sets none, so the same size as before).
 *  Whole class names, so Tailwind finds them. */
export const PAD = {
  stack: "gap-[calc(2.5rem_*_var(--app-gap,1))]",
  /** Numbers tiles: big, small, plain. */
  numBig: "p-[calc(1.5rem_*_var(--app-gap,1))] md:p-[calc(1.75rem_*_var(--app-gap,1))]",
  numSmall: "p-[calc(1rem_*_var(--app-gap,1))]",
  numPlain: "p-[calc(1.25rem_*_var(--app-gap,1))]",
  /** Table cells (rows and header) and a phone row. */
  cellY: "py-[calc(0.625rem_*_var(--app-gap,1))]",
  rowY: "py-[calc(0.875rem_*_var(--app-gap,1))]",
  /** Cards: tile, row, image and compact. */
  cardTile: "p-[calc(0.75rem_*_var(--app-gap,1))]",
  cardRowY: "py-[calc(0.75rem_*_var(--app-gap,1))]",
  cardImage: "p-[calc(1rem_*_var(--app-gap,1))]",
  cardCompactY: "py-[calc(0.5rem_*_var(--app-gap,1))]",
} as const
