import { test } from "node:test"
import assert from "node:assert/strict"
import { buildIn, isNewBuild } from "./version"

test("a tab knows its build and sees a new one, never an unknown one as new (22 Nov: an old tab kept old screens)", () => {
  assert.equal(buildIn("https://app.example.com/assets/index-DckUns_W.js"), "index-DckUns_W.js")
  assert.equal(buildIn('<script type="module" crossorigin src="/assets/index-Ab12_c-3.js"></script>'), "index-Ab12_c-3.js")
  assert.equal(buildIn("/src/main.tsx"), null)
  assert.equal(isNewBuild("index-A.js", "index-B.js"), true)
  assert.equal(isNewBuild("index-A.js", "index-A.js"), false)
  assert.equal(isNewBuild("index-A.js", null), false)
  assert.equal(isNewBuild(null, "index-B.js"), false)
})
