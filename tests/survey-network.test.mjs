import assert from "node:assert/strict";
import test from "node:test";
import { mergeSurvey } from "../app/survey-network.ts";
import { planRoute } from "../app/routing.ts";

const monday = new Date("2026-12-07T03:00:00Z"); // Monday 12:00 in Seoul
const sunday = new Date("2026-12-06T03:00:00Z");
const point = (id, lng, lat) => ({ id, position: [lng, lat], kind: "node", name: id, source: "osm" });
const graph = { points: [point("100", 126.9390, 37.5650), point("200", 126.9400, 37.5650)], edges: [] };
const v = "verified";
const node = (node_id, kind, lng, extra = {}) => ({ node_id, site_id: 1, kind, name: null, longitude: lng, latitude: 37.5650, osm_node_id: null,
  opening_hours: null, access_policy: "public", wheelchair_passable: true, verification_status: v, ...extra });
const edge = (edge_id, from_node_id, to_node_id, kind, extra = {}) => ({ edge_id, site_id: 1, from_node_id, to_node_id, kind, distance_m: 10,
  wheelchair_passable: true, width_m: 1.5, threshold_height_m: 0, slope_percent: 0, step_count: 0, surface: "tile", one_way: false, verification_status: v, ...extra });
function survey(change = () => {}) {
  const data = {
    sites: [{ site_id: 1, name: "s", verification_status: v }],
    nodes: [node(1, "entrance", 126.9391, { osm_node_id: 100, opening_hours: "Mo-Fr 07:00-22:00" }), node(2, "elevator_landing", 126.9393),
      node(3, "elevator_landing", 126.9395), node(4, "entrance", 126.9399, { osm_node_id: 200 })],
    edges: [edge(1, 1, 2, "corridor"), edge(2, 2, 3, "elevator", { distance_m: 1 }), edge(3, 3, 4, "corridor")],
    elevators: [{ edge_id: 2, levels_served: ["-1", "4"], operational_status: "operational", operating_hours: null, requires_permit: false }],
  };
  change(data);
  return data;
}
const route = (data, options = {}, at = monday) => planRoute(mergeSurvey(graph, data, at), "100", "200", options);

test("an approved building passage connects the outdoor graph, for walking and wheelchair", () => {
  for (const options of [{}, { wheelchair: true }]) {
    const result = route(survey(), options);
    assert.ok(result.primary, JSON.stringify(result));
    assert.deepEqual(result.primary.segments.map(s => s.type).filter(t => t === "elevator"), ["elevator"]);
  }
});

test("anything not approved stays out", () => {
  for (const change of [d => d.sites[0].verification_status = "unverified", d => d.nodes[1].verification_status = "unverified",
    d => d.edges[1].verification_status = "rejected"]) assert.ok(route(survey(change)).reason);
});

test("closed hours, unreadable hours and restricted access remove the passage", () => {
  assert.ok(route(survey(), {}, sunday).reason);
  assert.ok(route(survey(d => d.nodes[0].opening_hours = "Mon-Fri 07:00-22:00")).reason);
  for (const access_policy of ["closed", "staff_only", "permit_required"]) assert.ok(route(survey(d => d.nodes[3].access_policy = access_policy)).reason);
});

test("an out-of-service or permit-only elevator is never used", () => {
  for (const change of [d => d.elevators[0].operational_status = "out_of_service", d => d.elevators[0].requires_permit = true,
    d => d.elevators[0].operational_status = "restricted_hours", d => d.elevators = []]) assert.ok(route(survey(change)).reason);
});

test("an entrance a wheelchair cannot pass blocks wheelchair routes only", () => {
  const data = survey(d => d.nodes[3].wheelchair_passable = false);
  assert.ok(route(data).primary);
  assert.ok(route(data, { wheelchair: true }).reason);
});

test("unknown wheelchair information makes a candidate, never a confirmed route", () => {
  const result = route(survey(d => d.edges[0].wheelchair_passable = null), { wheelchair: true });
  assert.equal(result.primary.level, "candidate");
});

test("entrances without a chosen outdoor link are not connected automatically", () => {
  assert.ok(route(survey(d => d.nodes[3].osm_node_id = null)).reason);
});

test("without approved edges the graph is returned untouched", () => {
  assert.equal(mergeSurvey(graph, survey(d => d.edges = []), monday), graph);
});
