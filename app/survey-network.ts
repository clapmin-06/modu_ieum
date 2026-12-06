// Adds APPROVED field-survey data (entrances, corridors, elevators) to a walking graph.
// Read with the publishable key, so row level security only ever returns verified rows.
// Every rule here leans to the safe side: when in doubt, a segment is left out or marked unverified.
import { entranceOpening } from "./entrance-evidence.ts";
import { externalDistance } from "./external-validation.ts";
import type { Edge, Point, Position } from "./network.ts";

export const SURVEY_SOURCE = "ModuIeum 현장 조사";

type Verdict = boolean | null;
export type SurveyData = {
  sites: { site_id: number; name: string; verification_status: string }[];
  nodes: { node_id: number; site_id: number; kind: string; name: string | null; longitude: number; latitude: number; osm_node_id: number | null;
    opening_hours: string | null; access_policy: string; wheelchair_passable?: Verdict; verification_status: string; level?: string | null; note?: string | null }[];
  edges: { edge_id: number; site_id: number; from_node_id: number; to_node_id: number; kind: string; distance_m: number; wheelchair_passable: Verdict;
    width_m: number | null; threshold_height_m: number | null; slope_percent: number | null; step_count: number | null; surface: string | null;
    one_way: boolean; verification_status: string; note?: string | null; observed_at?: string | null }[];
  elevators: { edge_id: number; levels_served: string[]; operational_status: string; operating_hours: string | null; requires_permit: Verdict }[];
  /** Published photos only, each with a temporary link. */
  photos?: { node_id: number | null; edge_id: number | null; url: string }[];
};

const highway: Record<string, string> = { corridor: "corridor", door: "corridor", elevator: "elevator", ramp: "footway", steps: "steps", connector: "footway" };
const blockedAccess = new Set(["closed", "staff_only", "permit_required"]);
// Hours that are recorded but cannot be understood are treated as closed.
const openNow = (rule: string | null, at: Date) => !rule?.trim() || entranceOpening(rule, at) === "open";
const combine = (values: (Verdict | undefined)[]): Verdict =>
  values.includes(false) ? false : values.every(value => value === true) ? true : null;

/** Verified survey entrances and landings whose recorded hours exclude `at`, so routes through them are left out. */
export function closedSurveyPlaces(survey: SurveyData, at: Date) {
  const sites = new Set(survey.sites.filter(s => s.verification_status === "verified").map(s => s.site_id));
  return survey.nodes.filter(n => n.verification_status === "verified" && sites.has(n.site_id) && !blockedAccess.has(n.access_policy) &&
    n.opening_hours?.trim() && !openNow(n.opening_hours, at)).map(n => ({ name: n.name, hours: n.opening_hours! }));
}

export function mergeSurvey<T extends { points: Point[]; edges: Edge[] }>(graph: T, survey: SurveyData, at: Date): T {
  const sites = new Set(survey.sites.filter(s => s.verification_status === "verified").map(s => s.site_id));
  const nodes = new Map(survey.nodes
    .filter(n => n.verification_status === "verified" && sites.has(n.site_id) && !blockedAccess.has(n.access_policy) && openNow(n.opening_hours, at))
    .map(n => [n.node_id, n]));
  const outdoor = new Map(graph.points.filter(p => p.kind === "node").map(p => [p.id, p]));
  const elevators = new Map(survey.elevators.map(e => [e.edge_id, e]));
  const points = new Map<string, Point>();
  const edges: Edge[] = [];
  const connected = new Set<number>();

  // The graph id for a survey node; adds the node (and its link to the outdoor path) when first used.
  function idOf(nodeId: number) {
    const node = nodes.get(nodeId)!;
    const anchor = node.osm_node_id === null ? undefined : outdoor.get(String(node.osm_node_id));
    const position: Position = [node.longitude, node.latitude];
    const gap = anchor ? externalDistance(position, anchor.position) : Infinity;
    if (anchor && gap <= 1) return anchor.id; // same spot: it is the outdoor node
    const id = "survey-" + node.node_id;
    points.set(id, { id, position, kind: "node", name: node.name ?? "실내 지점 " + node.node_id, source: SURVEY_SOURCE, status: "verified", tags: { indoor: "yes" } });
    // The developer chose the outdoor link point, but the stretch itself was not surveyed: leave it unverified.
    if (anchor && !connected.has(nodeId)) {
      connected.add(nodeId);
      edges.push({ id: "survey-link-" + node.node_id, from: id, to: anchor.id, highway: "footway", distance: gap, source: SURVEY_SOURCE,
        wheelchair: node.wheelchair_passable === false ? false : null, slope: null, access: "service_review",
        tags: { indoor: "yes", moduieum_survey: "yes" }, status: "unverified" });
    }
    return id;
  }

  for (const edge of survey.edges) {
    const from = nodes.get(edge.from_node_id), to = nodes.get(edge.to_node_id);
    if (edge.verification_status !== "verified" || !from || !to || !highway[edge.kind] || !(edge.distance_m > 0)) continue;
    const tags: Record<string, string> = { indoor: "yes", moduieum_survey: "yes" };
    if (edge.kind === "elevator") {
      const lift = elevators.get(edge.edge_id);
      if (!lift || lift.operational_status === "out_of_service" || lift.requires_permit === true || !openNow(lift.operating_hours, at)) continue;
      // "restricted_hours" without readable hours cannot be checked.
      if (lift.operational_status === "restricted_hours" && !lift.operating_hours?.trim()) continue;
      if (lift.operational_status !== "unknown") tags.operational_status = "yes";
      tags.level = lift.levels_served.join(";");
    }
    if (edge.width_m !== null) tags.width = String(edge.width_m);
    if (edge.threshold_height_m !== null) tags["step:height"] = String(edge.threshold_height_m);
    if (edge.step_count !== null) tags.step_count = String(edge.step_count);
    if (edge.surface) tags.surface = edge.surface;
    if (edge.one_way) tags["oneway:foot"] = "yes";
    edges.push({
      id: "survey-edge-" + edge.edge_id, from: idOf(from.node_id), to: idOf(to.node_id), highway: highway[edge.kind], distance: edge.distance_m,
      source: SURVEY_SOURCE, status: "verified", tags,
      wheelchair: combine([edge.wheelchair_passable, from.wheelchair_passable, to.wheelchair_passable]),
      slope: edge.slope_percent === null ? null : Math.abs(edge.slope_percent) + "%",
      access: from.access_policy === "public" && to.access_policy === "public" ? "yes" : "service_review",
    });
  }
  if (!edges.length) return graph;
  return { ...graph, points: [...graph.points, ...points.values()], edges: [...graph.edges, ...edges] };
}

const CACHE_MS = 30_000;
let cache: { until: number; data: Promise<SurveyData | null> } | undefined;

async function fetchSurvey(): Promise<SurveyData | null> {
  const url = process.env.SUPABASE_URL?.trim(), key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return null;
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:") return null;
  const headers: Record<string, string> = { apikey: key };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  async function table<T>(name: string) {
    const request = new URL("/rest/v1/moduieum_survey_" + name, endpoint);
    request.search = new URLSearchParams({ select: "*", limit: "1000" }).toString();
    const res = await fetch(request, { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("survey " + name + " HTTP " + res.status);
    return (await res.json()) as T;
  }
  const [sites, nodes, edges, elevators] = await Promise.all([
    table<SurveyData["sites"]>("sites"), table<SurveyData["nodes"]>("nodes"),
    table<SurveyData["edges"]>("edges"), table<SurveyData["elevators"]>("elevators"),
  ]);
  // Photos are optional: routing must work without them (e.g. before the public-photo SQL is applied).
  const photos = await publishedPhotos(endpoint, headers, table).catch(error => {
    console.error("[survey] photos", error instanceof Error ? error.message : "unavailable");
    return [];
  });
  return { sites, nodes, edges, elevators, photos };
}

// Row and storage policies decide what is public; the publishable key cannot sign anything else.
async function publishedPhotos(endpoint: URL, headers: Record<string, string>,
  table: <T>(name: string) => Promise<T>): Promise<NonNullable<SurveyData["photos"]>> {
  const rows = await table<{ node_id: number | null; edge_id: number | null; storage_path: string;
    faces_or_plates_checked: boolean }[]>("photos");
  const published = rows.filter(row => row.faces_or_plates_checked === true);
  if (!published.length) return [];
  const res = await fetch(new URL("/storage/v1/object/sign/survey-photos", endpoint), {
    method: "POST", headers: { ...headers, "Content-Type": "application/json" }, cache: "no-store", redirect: "error",
    body: JSON.stringify({ expiresIn: 3600, paths: published.map(row => row.storage_path) }), signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error("sign HTTP " + res.status);
  const signed = (await res.json()) as { path?: string; signedURL?: string | null }[];
  const urls = new Map(signed.flatMap(item => item.path && item.signedURL
    ? [[item.path, new URL("/storage/v1" + item.signedURL, endpoint).toString()] as const] : []));
  return published.flatMap(row => {
    const url = urls.get(row.storage_path);
    return url ? [{ node_id: row.node_id, edge_id: row.edge_id, url }] : [];
  });
}

/** Approved survey data, cached briefly. Routing keeps working without it if it cannot be read. */
export function approvedSurvey(): Promise<SurveyData | null> {
  if (!cache || Date.now() > cache.until)
    cache = { until: Date.now() + CACHE_MS, data: fetchSurvey().catch(error => {
      console.error("[survey]", error instanceof Error ? error.message : "unavailable");
      return null;
    }) };
  return cache.data;
}
