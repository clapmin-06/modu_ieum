import assert from "node:assert/strict";
import test from "node:test";

process.env.SUPABASE_URL = "https://fake-project.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test_value";
const { AdminError, isPhotoTarget, loadPhotos, uploadPhoto } = await import("../app/admin/survey-db.ts");

const SHA = "a".repeat(64);
const photo = { data: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]), sha256: SHA };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const owners = { sites: "moduieum_survey_sites", nodes: "moduieum_survey_nodes", edges: "moduieum_survey_edges" };

/** Fake Supabase. `state` decides what each endpoint answers; every call is recorded. */
function fakeSupabase(state) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    calls.push({ method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: init.headers ?? {}, body: init.body });
    if (Object.values(owners).includes(url.pathname.split("/").pop()) && method === "GET") return json(state.owner ?? []);
    if (url.pathname === "/rest/v1/moduieum_survey_photos" && method === "GET") return json(state.photos ?? []);
    if (url.pathname === "/rest/v1/moduieum_survey_photos" && method === "POST")
      return state.insertFails ? json({}, 400) : json([{ photo_id: 7, ...JSON.parse(init.body) }]);
    if (url.pathname.startsWith("/storage/v1/object/sign/")) return state.signFails ? json({}, 500) : json(state.signed ?? []);
    if (url.pathname.startsWith("/storage/v1/object/survey-photos/") && method === "POST")
      return state.bucketMissing ? json({ message: "Bucket not found" }, 404) : json({ Key: "ok" });
    if (url.pathname.startsWith("/storage/v1/object/survey-photos/") && method === "DELETE") return json({});
    return json({ error: "unexpected " + method + " " + url.pathname }, 500);
  };
  return calls;
}
const rejects = (promise, status, pattern) =>
  assert.rejects(promise, error => error instanceof AdminError && error.status === status && pattern.test(error.message));
const pending = { owner: [{ verification_status: "unverified" }] };

test("only sites, nodes and edges can own photos", () => {
  for (const ok of ["site", "node", "edge"]) assert.equal(isPhotoTarget(ok), true);
  for (const bad of ["observation", "sites", "constructor", "", null, undefined, 3]) assert.equal(isPhotoTarget(bad), false, String(bad));
});

for (const [target, column] of [["site", "site_id"], ["node", "node_id"], ["edge", "edge_id"]]) {
  test(`a photo is stored privately and recorded directly on the ${target}`, async () => {
    const calls = fakeSupabase({ ...pending, photos: [] });
    const row = await uploadPhoto(target, 12, photo, 10);
    assert.equal(row.photo_id, 7);
    const upload = calls.find(c => c.method === "POST" && c.path.startsWith("/storage/"));
    assert.equal(upload.path, `/storage/v1/object/survey-photos/${target}-12/${SHA}.jpg`);
    assert.equal(upload.headers["Content-Type"], "image/jpeg");
    assert.equal(upload.headers["x-upsert"], "false", "never overwrite an existing photo");
    assert.equal(upload.headers.apikey, "sb_secret_test_value");
    const record = JSON.parse(calls.find(c => c.method === "POST" && c.path === "/rest/v1/moduieum_survey_photos").body);
    assert.deepEqual(record, { [column]: 12, storage_path: `${target}-12/${SHA}.jpg`, location_stripped: true, byte_size: 6, sha256: SHA });
    assert.equal(calls.find(c => c.method === "GET" && c.path === "/rest/v1/moduieum_survey_photos").query[column], "eq.12");
  });
}

test("refuses duplicates, full targets, rejected targets and unknown targets without uploading", async () => {
  let calls = fakeSupabase({ ...pending, photos: [{ sha256: SHA }] });
  await rejects(uploadPhoto("node", 12, photo, 10), 409, /이미 올린/);
  calls = fakeSupabase({ ...pending, photos: Array.from({ length: 10 }, (_, i) => ({ sha256: String(i) })) });
  await rejects(uploadPhoto("node", 12, photo, 10), 409, /10장/);
  calls = fakeSupabase({ owner: [{ verification_status: "rejected" }] });
  await rejects(uploadPhoto("edge", 12, photo, 10), 409, /반려/);
  calls = fakeSupabase({ owner: [] });
  await rejects(uploadPhoto("site", 12, photo, 10), 404, /찾을 수 없습니다/);
  assert.equal(calls.some(c => c.path.startsWith("/storage/")), false);
});

test("a missing bucket gives a clear setup message", async () => {
  fakeSupabase({ ...pending, photos: [], bucketMissing: true });
  await rejects(uploadPhoto("node", 12, photo, 10), 503, /survey-photos/);
});

test("if the database record fails, the uploaded file is removed again", async () => {
  const calls = fakeSupabase({ ...pending, photos: [], insertFails: true });
  await rejects(uploadPhoto("node", 12, photo, 10), 502, /취소/);
  assert.ok(calls.some(c => c.method === "DELETE" && c.path === `/storage/v1/object/survey-photos/node-12/${SHA}.jpg`));
});

test("photos are grouped by site, node and edge with signed links", async () => {
  fakeSupabase({
    photos: [
      { photo_id: 10, site_id: 3, node_id: null, edge_id: null, storage_path: "site-3/a.jpg" },
      { photo_id: 11, site_id: null, node_id: 5, edge_id: null, storage_path: "node-5/a.jpg" },
      { photo_id: 12, site_id: null, node_id: 5, edge_id: null, storage_path: "node-5/b.jpg" },
      { photo_id: 13, site_id: null, node_id: null, edge_id: 9, storage_path: "edge-9/a.jpg" },
      { photo_id: 14, site_id: null, node_id: null, edge_id: null, storage_path: "legacy/a.jpg" },
    ],
    signed: [
      { path: "site-3/a.jpg", signedURL: "/object/sign/survey-photos/site-3/a.jpg?token=t1" },
      { path: "node-5/a.jpg", signedURL: "/object/sign/survey-photos/node-5/a.jpg?token=t2" },
      { path: "node-5/b.jpg", signedURL: null, error: "nope" },
      { path: "edge-9/a.jpg", signedURL: "/object/sign/survey-photos/edge-9/a.jpg?token=t3" },
    ],
  });
  const result = await loadPhotos();
  assert.deepEqual(Object.keys(result).sort(), ["edge:9", "node:5", "site:3"], "photos without a site/node/edge are ignored");
  assert.equal(result["node:5"].length, 2);
  assert.equal(result["site:3"][0].url, "https://fake-project.supabase.co/storage/v1/object/sign/survey-photos/site-3/a.jpg?token=t1");
  assert.equal(result["node:5"][1].url, null, "a photo whose link could not be made is shown as unavailable");
});

test("photos still load when signing links fails", async () => {
  fakeSupabase({ photos: [{ photo_id: 10, site_id: 3, node_id: null, edge_id: null, storage_path: "site-3/a.jpg" }], signFails: true });
  const result = await loadPhotos();
  assert.equal(result["site:3"][0].url, null);
});
