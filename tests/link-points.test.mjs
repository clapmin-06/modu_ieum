import assert from "node:assert/strict";
import test from "node:test";
import { linkPoints } from "../app/admin/link-points.ts";

const point = (id, lng) => ({ id, position: [lng, 37.565], kind: "node", name: id, source: "t" });
const edge = (from, to, highway = "footway", tags = {}) => ({ id: from + "-" + to, from, to, highway, tags });

test("islands are marked unusable and listed after connected points; indoor ways do not connect them", () => {
  const graph = {
    points: [point("1", 126.9390), point("2", 126.9392), point("3", 126.9393), point("8", 126.93881), point("9", 126.9389)],
    edges: [edge("1", "2"), edge("2", "3"), edge("8", "9", "steps"), edge("9", "1", "corridor", { indoor: "yes" })],
  };
  const { points, lines } = linkPoints(graph, [126.9388, 37.565]);
  assert.deepEqual(points.map(p => [p.id, p.connected]), [["1", true], ["2", true], ["3", true], ["8", false], ["9", false]]);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines.filter(l => l.steps).map(l => l.connected), [false]);
  assert.equal(linkPoints(graph, [126.95, 37.565]).points.length, 0);
});
