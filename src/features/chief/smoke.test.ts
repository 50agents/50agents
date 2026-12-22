import { test } from "node:test"
import assert from "node:assert/strict"
import { drawsTable } from "./smoke"

// Ticket (b), 27 Nov: the table journey scores what the screen draws, so a markdown table passes as the widget does.
test("a table widget or a markdown table passes; words alone do not", () => {
  assert.ok(drawsTable('Here.\n\n```widget\n{"type": "table", "props": {"columns": ["Name"], "rows": [["Red"]]}}\n```'))
  assert.ok(drawsTable("The primary colours:\n| Name |\n| --- |\n| Red |\n| Yellow |\n| Blue |\n\nWant more?"))
  assert.ok(!drawsTable("Red, yellow and blue."))
  assert.ok(!drawsTable("| not a table"))
})
