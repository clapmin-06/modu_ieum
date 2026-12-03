import assert from "node:assert/strict";
import test from "node:test";
import { distanceMeters, parseEdge, parseNode } from "../app/admin/entry-validation.ts";

process.env.SUPABASE_URL = "https://fake-project.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test_value";
const { AdminError, getPending, updateEdge, updateNode } = await import("../app/admin/survey-db.ts");

const json = body => new Response(JSON.stringify(body), { status: 200 });
function fake(rows, { patchMatches = true } = {}) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET", table = url.pathname.split("/").pop();
    calls.push({ method, table, query: Object.fromEntries(url.searchParams), body: init.body ? JSON.parse(init.body) : undefined });
    if (method === "PATCH") return json(patchMatches ? [JSON.parse(init.body)] : []);
    const id = url.searchParams.get("node_id") ?? url.searchParams.get("edge_id");
    return json(rows[table]?.[id?.slice(3)] ? [rows[table][id.slice(3)]] : []);
  };
  return calls;
}
const nodeRow = { node_id: 5, site_id: 1, verification_status: "unverified", wheelchair_passable: true, latitude: 37.5649, longitude: 126.9388 };
const form = { site_id: "9", kind: "entrance", coordinates: "37.5649, 126.9388", level: "1", access_policy: "unknown" };

test("only pending rows can be loaded or changed", async () => {
  for (const status of ["verified", "rejected"]) {
    const calls = fake({ moduieum_survey_nodes: { 5: { ...nodeRow, verification_status: status } } });
    await assert.rejects(getPending("nodes", 5), error => error instanceof AdminError && error.status === 409);
    await assert.rejects(updateNode(5, parseNode(form, new Date(), true)), error => error.status === 409);
    assert.equal(calls.some(c => c.method === "PATCH"), false);
  }
});

test("a node edit keeps its site and status, can clear wheelchair info, and keeps an unknown date", async () => {
  const calls = fake({ moduieum_survey_nodes: { 5: nodeRow } });
  await updateNode(5, parseNode(form, new Date(), true));
  const patch = calls.find(c => c.method === "PATCH");
  assert.equal(patch.query.verification_status, "eq.unverified", "never overwrite a row approved meanwhile");
  assert.equal(patch.body.site_id, 1);
  assert.equal(patch.body.wheelchair_passable, null);
  assert.equal("observed_at" in patch.body, false);
  assert.equal("verification_status" in patch.body, false);
});

test("an approval that happens during the edit is not overwritten", async () => {
  fake({ moduieum_survey_nodes: { 5: nodeRow } }, { patchMatches: false });
  await assert.rejects(updateNode(5, parseNode(form, new Date(), true)), error => error.status === 409);
});

test("an edge cannot be turned into an elevator, and a blank distance is recalculated", async () => {
  const rows = {
    moduieum_survey_edges: { 3: { edge_id: 3, site_id: 1, kind: "corridor", verification_status: "unverified" } },
    moduieum_survey_nodes: { 5: nodeRow, 6: { ...nodeRow, node_id: 6, longitude: 126.9389 } },
  };
  const edge = { site_id: "1", from_node_id: "5", to_node_id: "6", kind: "corridor" };
  let calls = fake(rows);
  await assert.rejects(updateEdge(3, parseEdge({ ...edge, kind: "elevator", levels_served: "-1, 1", operational_status: "unknown" }, new Date(), true), distanceMeters),
    error => error.status === 400 && /승강기/.test(error.message));
  assert.equal(calls.some(c => c.method === "PATCH"), false);
  calls = fake(rows);
  await updateEdge(3, parseEdge(edge, new Date(), true), distanceMeters);
  const patch = calls.find(c => c.method === "PATCH");
  assert.ok(patch.body.distance_m > 8 && patch.body.distance_m < 10, String(patch.body.distance_m));
});
