import assert from "node:assert/strict";
import test from "node:test";
import { distanceMeters, ELEVATOR_DISTANCE_M, formatCoordinates, parseCoordinates, parseEdge, parseNode, parseSite, ValidationError } from "../app/admin/entry-validation.ts";

const rejects = (fn, pattern) => assert.throws(fn, error => error instanceof ValidationError && (!pattern || pattern.test(error.message)));
const node = { site_id: "1", kind: "entrance", coordinates: "37.5648897, 126.9388024", level: "-1", access_policy: "unknown", observed_at: "2026-12-02T10:00" };
const edge = { site_id: "1", from_node_id: "10", to_node_id: "11", kind: "corridor", observed_at: "2026-12-02T10:00" };

test("coordinates are latitude, longitude within Korea and swapped pairs are caught", () => {
  assert.deepEqual(parseCoordinates("37.5649, 126.9388"), { latitude: 37.5649, longitude: 126.9388 });
  assert.deepEqual(parseCoordinates("37.5649 126.9388"), { latitude: 37.5649, longitude: 126.9388 });
  rejects(() => parseCoordinates("126.9388, 37.5649"), /순서/);
  rejects(() => parseCoordinates("37.5649"), /형식/);
  rejects(() => parseCoordinates("abc, def"), /숫자/);
  rejects(() => parseCoordinates("10, 20"), /범위/);
});

test("distance matches the seeded corridor length", () => {
  const d = distanceMeters({ latitude: 37.5648897, longitude: 126.9388024 }, { latitude: 37.5648729, longitude: 126.9388884 });
  assert.ok(Math.abs(d - 7.81) < 0.05, String(d));
});

test("site requires a name and caps lengths", () => {
  assert.deepEqual(parseSite({ name: " 경영관 " }), { name: "경영관", description: null });
  rejects(() => parseSite({ name: "  " }), /이름/);
  rejects(() => parseSite({ name: "x".repeat(81) }), /80/);
});

test("node validates kind, floor and defaults unknown fields to null", () => {
  const row = parseNode(node);
  assert.equal(row.site_id, 1);
  assert.equal(row.level, "-1");
  assert.equal(row.osm_node_id, null);
  assert.equal(row.opening_hours, null);
  assert.equal(row.verification_status, undefined, "entry must never choose a verification status");
  rejects(() => parseNode({ ...node, kind: "teleporter" }), /종류/);
  rejects(() => parseNode({ ...node, level: "B1" }), /층/);
  rejects(() => parseNode({ ...node, site_id: "0" }), /조사 장소/);
  rejects(() => parseNode({ ...node, access_policy: "anyone" }), /출입/);
  rejects(() => parseNode({ ...node, osm_node_id: "-4" }), /OSM/);
});

test("edge keeps unknown measurements null and rejects self loops and bad ranges", () => {
  const { edge: row, elevator } = parseEdge(edge);
  assert.equal(row.distance_m, null);
  assert.equal(row.wheelchair_passable, null);
  assert.equal(row.width_m, null);
  assert.equal(row.one_way, false);
  assert.equal(elevator, null);
  rejects(() => parseEdge({ ...edge, to_node_id: "10" }), /달라야/);
  rejects(() => parseEdge({ ...edge, width_m: "0" }), /범위/);
  rejects(() => parseEdge({ ...edge, slope_percent: "250" }), /범위/);
  rejects(() => parseEdge({ ...edge, step_count: "1.5" }), /숫자/);
  rejects(() => parseEdge({ ...edge, wheelchair_passable: "maybe" }), /휠체어/);
  assert.equal(parseEdge({ ...edge, wheelchair_passable: "false", width_m: "1.2" }).edge.wheelchair_passable, false);
});

test("elevator edges need at least two distinct floors and ignore elevator fields otherwise", () => {
  const lift = { ...edge, kind: "elevator", levels_served: "-1, 1", door_width_m: "0.9", operational_status: "unknown", braille_buttons: "true" };
  const { elevator } = parseEdge(lift);
  assert.deepEqual(elevator.levels_served, ["-1", "1"]);
  assert.equal(elevator.door_width_m, 0.9);
  assert.equal(elevator.braille_buttons, true);
  assert.equal(elevator.car_width_m, null);
  rejects(() => parseEdge({ ...lift, levels_served: "1" }), /2개 이상/);
  rejects(() => parseEdge({ ...lift, levels_served: "1, 1" }), /2개 이상/);
  rejects(() => parseEdge({ ...lift, operational_status: "flying" }), /운행/);
  assert.equal(parseEdge({ ...edge, levels_served: "-1, 1" }).elevator, null);
});

test("nodes and edges require a survey date that is not in the future", () => {
  const now = new Date("2026-12-02T12:00:00Z");
  assert.match(parseNode(node, now).observed_at, /^2026-12-0\dT/);
  assert.match(parseEdge(edge, now).edge.observed_at, /^2026-12-0\dT/);
  rejects(() => parseNode({ ...node, observed_at: "" }, now), /일시/);
  rejects(() => parseNode({ ...node, observed_at: "not a date" }, now), /일시/);
  rejects(() => parseEdge({ ...edge, observed_at: undefined }, now), /일시/);
  rejects(() => parseNode({ ...node, observed_at: "2031-01-01T00:00" }, now), /미래/);
  rejects(() => parseEdge({ ...edge, observed_at: "2031-01-01T00:00" }, now), /미래/);
});

test("memos are optional, trimmed and capped at 500 characters", () => {
  assert.equal(parseNode(node).note, null);
  assert.equal(parseNode({ ...node, note: "  후문 쪽 문턱 있음  " }).note, "후문 쪽 문턱 있음");
  assert.equal(parseEdge(edge).edge.note, null);
  assert.equal(parseEdge({ ...edge, note: "복도 폭이 좁음" }).edge.note, "복도 폭이 좁음");
  assert.equal(parseSite({ name: "경영관", description: " 메모 " }).description, "메모");
  rejects(() => parseNode({ ...node, note: "x".repeat(501) }), /500/);
  rejects(() => parseEdge({ ...edge, note: "x".repeat(501) }), /500/);
});

test("coordinates picked on the map round-trip through the text field", () => {
  const text = formatCoordinates(37.564889712345, 126.9388024);
  assert.equal(text, "37.5648897, 126.9388024");
  assert.deepEqual(parseCoordinates(text), { latitude: 37.5648897, longitude: 126.9388024 });
});

test("elevator edges ignore any distance and use the placeholder", () => {
  const lift = { ...edge, kind: "elevator", levels_served: "-1, 1", operational_status: "unknown" };
  assert.equal(parseEdge(lift).edge.distance_m, ELEVATOR_DISTANCE_M);
  assert.equal(parseEdge({ ...lift, distance_m: "250" }).edge.distance_m, ELEVATOR_DISTANCE_M);
  assert.equal(parseEdge({ ...edge, distance_m: "12.5" }).edge.distance_m, 12.5);
});

test("nodes record wheelchair passability only when it was actually checked", () => {
  assert.equal("wheelchair_passable" in parseNode(node), false);
  assert.equal(parseNode({ ...node, wheelchair_passable: "true" }).wheelchair_passable, true);
  assert.equal(parseNode({ ...node, wheelchair_passable: "false" }).wheelchair_passable, false);
  rejects(() => parseNode({ ...node, wheelchair_passable: "maybe" }), /휠체어/);
});
