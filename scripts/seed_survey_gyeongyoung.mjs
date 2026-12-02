// Seeds the Business School building (경영관) corridors from the expanded OSM snapshot as
// UNVERIFIED survey candidates, so field work starts from a checklist instead of a blank form.
//
//   node scripts/seed_survey_gyeongyoung.mjs           # preview only, writes nothing
//   node scripts/seed_survey_gyeongyoung.mjs --apply   # inserts into Supabase (needs .env.local)
//
// Only facts present in OSM are copied (geometry, floor, entrance flag, opening hours, outdoor anchor id).
// Everything about accessibility stays NULL = unknown. Nothing is marked verified.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const apply = process.argv.includes("--apply");
const SITE_NAME = "경영관";
const CORRIDOR_WAYS = [1451926775, 1500959020]; // 경영관 지하 1층 통로, 경영관 1층 통로

const osm = JSON.parse(readFileSync(join(root, "data/phase1/sinchon-expansion/sinchon_osm_expanded.json"), "utf8"));
const nodeTags = new Map(osm.elements.filter(e => e.type === "node").map(e => [e.id, e.tags ?? {}]));
const haversine = (a, b) => {
  const rad = x => x * Math.PI / 180, R = 6371008.8;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

const nodes = new Map(); // osm node id -> row
const edges = [];
for (const id of CORRIDOR_WAYS) {
  const way = osm.elements.find(e => e.type === "way" && e.id === id);
  if (!way?.geometry || way.geometry.length !== way.nodes.length) throw new Error("OSM way " + id + " has no usable geometry");
  const level = way.tags.layer ?? way.tags.level;
  if (level === undefined) throw new Error("OSM way " + id + " has no floor tag");
  way.nodes.forEach((osmId, i) => {
    if (nodes.has(osmId)) return;
    const tags = nodeTags.get(osmId) ?? {};
    nodes.set(osmId, {
      osm_node_id: osmId, kind: tags.entrance ? "entrance" : "junction", name: tags.name ?? null,
      longitude: way.geometry[i].lon, latitude: way.geometry[i].lat, level: String(level),
      opening_hours: tags.opening_hours ?? null,
    });
  });
  for (let i = 0; i + 1 < way.nodes.length; i++) {
    const distance = haversine(way.geometry[i], way.geometry[i + 1]);
    if (distance > 0) edges.push({ from: way.nodes[i], to: way.nodes[i + 1], kind: "corridor", distance_m: Math.round(distance * 100) / 100, osmWay: id });
  }
}

console.log(`Site: ${SITE_NAME}  (unverified)`);
console.log(`Nodes (${nodes.size}):`);
for (const n of nodes.values())
  console.log(`  osm ${n.osm_node_id}  ${n.kind.padEnd(8)} level ${n.level.padStart(2)}  (${n.latitude}, ${n.longitude})` +
    (n.opening_hours ? `  hours ${n.opening_hours}` : "") + (n.name ? `  "${n.name}"` : ""));
console.log(`Edges (${edges.length}):`);
for (const e of edges) console.log(`  ${e.from} -> ${e.to}  ${e.kind}  ${e.distance_m} m  (way ${e.osmWay})`);
console.log("All accessibility attributes stay NULL (unknown). No elevator or floor link exists in OSM; add on site.");

if (!apply) {
  console.log("\nPreview only. Re-run with --apply to insert.");
  process.exit(0);
}

process.loadEnvFile(join(root, ".env.local"));
const url = process.env.SUPABASE_URL?.trim(), key = process.env.SUPABASE_SECRET_KEY?.trim();
if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SECRET_KEY missing in .env.local");
const endpoint = new URL(url);
if (endpoint.protocol !== "https:") throw new Error("SUPABASE_URL must be https");
const headers = { apikey: key, "Content-Type": "application/json", Prefer: "return=representation" };
if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;

async function rest(path, { method = "GET", query = {}, body } = {}) {
  const u = new URL("/rest/v1/" + path, endpoint);
  u.search = new URLSearchParams(query).toString();
  const res = await fetch(u, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`${method} ${path} failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const existing = await rest("moduieum_survey_sites", { query: { select: "site_id", name: "eq." + SITE_NAME } });
if (existing.length) throw new Error(`Site "${SITE_NAME}" already exists (site_id ${existing[0].site_id}). Nothing inserted.`);

const [site] = await rest("moduieum_survey_sites", { method: "POST", body: {
  name: SITE_NAME, description: "Seeded from OSM corridors 1451926775 and 1500959020. Needs on-site verification." } });
const rows = await rest("moduieum_survey_nodes", { method: "POST", body: [...nodes.values()].map(n => ({ ...n, site_id: site.site_id })) });
const idOf = new Map(rows.map(r => [Number(r.osm_node_id), r.node_id]));
await rest("moduieum_survey_edges", { method: "POST", body: edges.map(e => ({
  site_id: site.site_id, from_node_id: idOf.get(e.from), to_node_id: idOf.get(e.to), kind: e.kind, distance_m: e.distance_m })) });
console.log(`\nInserted site ${site.site_id}, ${rows.length} nodes, ${edges.length} edges (all unverified).`);
