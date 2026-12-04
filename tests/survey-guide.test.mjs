import assert from "node:assert/strict";
import test from "node:test";
import { surveyGuide } from "../app/survey-guide.ts";

const node = (node_id, lng, level, name, note = null) => ({ node_id, longitude: lng, latitude: 37.565, level, name, note });
const edge = (edge_id, from, to, kind) => ({ edge_id, from_node_id: from, to_node_id: to, kind, distance_m: 10, wheelchair_passable: true, note: null, observed_at: "2026-12-03T00:00:00+00:00" });
const survey = {
  nodes: [node(9, 126.1, "-1", "지하 출입구", "경사로"), node(10, 126.2, "-1", "지하 승강기 앞"), node(11, 126.2, "4", "4층 승강기 앞"), node(12, 126.3, "4", "4층 출입구")],
  edges: [edge(7, 9, 10, "corridor"), edge(8, 10, 11, "elevator"), edge(9, 11, 12, "corridor")],
  photos: [{ node_id: 10, edge_id: null, url: "u10" }],
};
const at = lng => [lng, 37.565];

test("steps follow the direction of travel and each photo appears once", () => {
  const forward = surveyGuide(["w:0", "survey-link-9", "survey-edge-7", "survey-edge-8", "survey-edge-9"],
    [at(126.0), at(126.09), at(126.1), at(126.2), at(126.2), at(126.3)], survey);
  assert.deepEqual(forward.sections.map(s => s.verified), [false, true, true, true]);
  assert.equal(forward.steps[0].title, "복도: 지하 출입구 → 지하 승강기 앞");
  assert.equal(forward.steps[1].title, "승강기 지하 1층 → 4층");
  assert.ok(forward.steps[0].details.includes("지하 출입구 – 경사로"));
  assert.deepEqual(forward.steps.flatMap(s => s.photos), ["u10"]);
  const back = surveyGuide(["survey-edge-9", "survey-edge-8", "survey-edge-7"], [at(126.3), at(126.2), at(126.2), at(126.1)], survey);
  assert.deepEqual(back.steps.map(s => s.title), ["복도: 4층 출입구 → 4층 승강기 앞", "승강기 4층 → 지하 1층", "복도: 지하 승강기 앞 → 지하 출입구"]);
});

test("a route without surveyed segments has no guide", () => {
  assert.equal(surveyGuide(["w:0"], [at(1), at(2)], survey), undefined);
});
