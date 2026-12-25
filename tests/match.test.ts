import assert from "node:assert/strict"
import { test } from "node:test"
import { match } from "../src/lib/match.ts"

test("how much two people agree", () => {
  assert.equal(match(0, 0), null)
  assert.equal(match(9, 9), null, "too few to say anything")
  assert.equal(match(10, 10), 86)
  assert.equal(match(10, 5), 50)
  assert.equal(match(10, 0), 14)
  assert.equal(match(100, 100), 98)
  assert.equal(match(1_000, 1_000), 100)
  assert.equal(match(1_000, 0), 0)
})

test("always saying the opposite is as far from the middle as always saying the same", () => {
  for (const both of [10, 37, 200]) {
    for (let same = 0; same <= both; same++) {
      const sum = match(both, same)! + match(both, both - same)!
      // Halves are rounded up.
      assert.ok(sum === 100 || sum === 101, `${both}, ${same}: ${sum}`)
    }
  }
})
