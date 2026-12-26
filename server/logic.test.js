import test from "node:test";
import assert from "node:assert";
import { points, scoreboard } from "./logic.js";
test("points", () => {
  assert.equal(points(0, 4), 10);
  assert.equal(points(1, 4), 3);
  assert.equal(points(2, 4), 0);
});
test("wides are not legal balls", () => {
  const s = scoreboard([
    { runs: 0, extra: 1, legal: false },
    { runs: 4, extra: 0, legal: true },
  ]);
  assert.equal(s.overs, "0.1");
  assert.equal(s.runs, 5);
});
