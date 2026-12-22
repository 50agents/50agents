// The tab icon is one: the screens' index.html and the server's own pages (sign-in) carry the same tag as the website's.
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FAVICON } from "./favicon"

test("index.html carries the same tab icon as the server's pages", () => {
  const html = fs.readFileSync(path.join(import.meta.dirname, "../../index.html"), "utf8")
  assert.ok(html.includes(FAVICON), "index.html's icon differs from src/server/favicon.ts")
  assert.ok(FAVICON.startsWith('<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,'))
  assert.ok(!FAVICON.includes('"', FAVICON.indexOf("href=") + 6) || FAVICON.lastIndexOf('"') === FAVICON.length - 2, "a quote inside the data link would end it early")
})
