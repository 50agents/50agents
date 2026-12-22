import { describe, test } from "node:test"
import assert from "node:assert/strict"
import { labelShown } from "./chart-axis"

describe("x-axis labels when slots are narrow (P152)", () => {
  const shown = (n: number, every: number) => Array.from({ length: n }, (_, i) => i).filter(i => labelShown(i, n, every))
  test("12 groups, every 2nd: six labels ending on the last (was only the last)", () => assert.deepEqual(shown(12, 2), [1, 3, 5, 7, 9, 11]))
  test("odd counts and every 3rd: the last always shows, spaced evenly", () => {
    assert.deepEqual(shown(7, 2), [0, 2, 4, 6])
    assert.deepEqual(shown(12, 3), [2, 5, 8, 11])
  })
  test("wide slots: every label", () => assert.equal(shown(8, 1).length, 8))
})
