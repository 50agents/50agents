// The pure part of the chart (no React), so app tests load it in Node: the group shape and the y-axis. Moved from
// `features/apps/views.ts` with the drawing (X5, 30 Nov); Apps re-exports both from there.

export type ChartGroup = { key: string; label: string; value: number }

/** The y-axis of a chart: its top and the values of its gridlines. A count (no `sum`) only ever shows whole numbers (max 1 gives
 *  0 and 1, never 0.5); a sum keeps the round top (1, 2, 2.5 or 5 times a power of ten) with a line at a half. */
export function axisTicks(top: number, whole: boolean): { max: number; ticks: number[] } {
  const v = Number.isFinite(top) ? Math.max(0, top) : 0
  if (whole) {
    const n = Math.max(1, Math.ceil(v))
    if (n <= 4) return { max: n, ticks: Array.from({ length: n + 1 }, (_, i) => i) }
    // the smallest 1, 2 or 5 times a power of ten that gives at most 4 steps
    const steps: number[] = []; for (let p = 1; p <= n * 10; p *= 10) steps.push(p, 2 * p, 5 * p)
    const step = steps.find(st => Math.ceil(n / st) <= 4) ?? n
    const max = Math.ceil(n / step) * step
    return { max, ticks: Array.from({ length: max / step + 1 }, (_, i) => i * step) }
  }
  let max = 1
  if (v > 0) { const p = 10 ** Math.floor(Math.log10(v)), m = v / p; max = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p }
  return { max, ticks: [0, max / 2, max] }
}

/** P152: which x-axis labels show when slots are narrow and only every `every`th fits: counted back from the last, so the last
 *  always shows and the spacing is even. (The rule before also required `i % every === 0`, which with an even count and every
 *  2 left only the last label: 12 months showed "Dec" alone.) */
export const labelShown = (i: number, n: number, every: number) => every <= 1 || (n - 1 - i) % every === 0
