import { approvedSurvey, mergeSurvey } from "../../survey-network.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Edge, Network, Point, Position, Tags } from "../../network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type NodeRow = { osm_node_id: number; longitude: number; latitude: number; source_id: string; verification_status: string };
type EdgeRow = {
  osm_way_id: number; segment_index: number; from_node_id: number; to_node_id: number;
  highway: string; distance_m: number; source_id: string; wheelchair_passable: boolean | null; slope_percent: number | null;
  pedestrian_access: string; osm_tags: Tags; verification_status: string;
};
type BuildingRow = { building_id: number; name: string | null; geometry: { type: string; coordinates: unknown };
  source_id: string; osm_id: number | null; osm_type: string | null; verification_status: string; osm_tags: Tags };
type SnapshotFeature = { geometry: { coordinates: [Position, Position] }; properties: {
  edge_id: string; from_node_id: number; to_node_id: number; highway: string; distance_m: number; source: string;
  wheelchair: string; slope: string; pedestrian_access: string; osm_tags: Tags;
} };

async function remote(): Promise<Network> {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) throw Error("Supabase 읽기 URL 또는 공개 키가 설정되지 않았습니다.");
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) {
    throw Error("Supabase 읽기 URL 설정을 확인해 주세요.");
  }
  async function table<T>(name: string, select: string, order: string) {
    const rows: T[] = [];
    const limit = 500;
    const signal = AbortSignal.timeout(12_000);
    for (let offset = 0; ; ) {
      const request = new URL("/rest/v1/moduieum_" + name, endpoint);
      request.search = new URLSearchParams({ select, order, limit: String(limit), offset: String(offset) }).toString();
      const headers: Record<string, string> = { apikey: key! };
      if (key!.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
      const res = await fetch(request, { headers, signal, cache: "no-store", redirect: "error" });
      if (!res.ok) throw Error("Supabase 지도 데이터 조회 실패 (HTTP " + res.status + ").");
      const page: T[] = await res.json();
      if (page.length === 0) return rows;
      rows.push(...page);
      offset += page.length;
    }
  }
  const [nodes, rawEdges, buildings, sources] = await Promise.all([
    table<NodeRow>("walk_nodes", "osm_node_id,longitude,latitude,source_id,verification_status", "osm_node_id"),
    table<EdgeRow>("walk_edges", "osm_way_id,segment_index,from_node_id,to_node_id,highway,distance_m,source_id,wheelchair_passable,slope_percent,pedestrian_access,osm_tags,verification_status", "osm_way_id,segment_index"),
    table<BuildingRow>("buildings", "building_id,name,geometry,source_id,osm_id,osm_type,verification_status,osm_tags", "building_id"),
    table<{source_id: string; source_file: string; snapshot_at: string}>("sources", "source_id,source_file,snapshot_at", "source_id"),
  ]);
  if (!nodes.length || !rawEdges.length) throw Error("Supabase에 가져온 보행 데이터가 없습니다.");
  const source = new Map(sources.map(row => [row.source_id, row.source_file]));
  const sourceName = (id: string) => source.get(id) ?? id;
  const sourceDates = new Map(sources.map(row=>[row.source_id,row.snapshot_at]));
  const points: Point[] = nodes.map(n => ({
    id: String(n.osm_node_id), position: [n.longitude, n.latitude], kind: "node",
    name: "OSM 노드 " + n.osm_node_id, source: sourceName(n.source_id), status: n.verification_status,
  }));
  const ids = new Set(points.map(point => point.id));
  if (rawEdges.some(e => !ids.has(String(e.from_node_id)) || !ids.has(String(e.to_node_id)))) {
    throw Error("Supabase 보행 데이터의 노드 참조를 확인해 주세요.");
  }
  for (const b of buildings) {
    const position = geometryPosition(b.geometry?.coordinates);
    if (position) points.push({
      id: "building:" + b.building_id, kind: "building", position,
      name: b.name || b.osm_tags?.name || "건물 " + b.building_id,
      source: sourceName(b.source_id), status: b.verification_status, tags: b.osm_tags,
    });
  }
  return { mode: "supabase", points, edges: rawEdges.map(e => ({
    id: e.osm_way_id + ":" + e.segment_index, from: String(e.from_node_id), to: String(e.to_node_id),
    highway: e.highway, distance: e.distance_m, source: sourceName(e.source_id), wheelchair: e.wheelchair_passable,
    snapshotAt: sourceDates.get(e.source_id), slope: e.slope_percent, access: e.pedestrian_access, tags: e.osm_tags, status: e.verification_status,
  })) };
}

function geometryPosition(coordinates: unknown): Position | undefined {
  const points: Position[] = [];
  function visit(value: unknown) {
    if (!Array.isArray(value)) return;
    const [x,y] = value;
    if (typeof x === "number" && typeof y === "number" && Math.abs(x) <= 180 && Math.abs(y) <= 90) {
      points.push([x,y]);
    } else value.forEach(visit);
  }
  visit(coordinates);
  if (!points.length) return;
  const bounds = points.reduce(([w,s,e,n], [x,y]) => [Math.min(w,x),Math.min(s,y),Math.max(e,x),Math.max(n,y)],
    [180,90,-180,-90]);
  return [(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
}

async function snapshot(reason: string): Promise<Network> {
  const file = await readFile(join(process.cwd(), "data", "phase1", "walk_network.geojson"), "utf8");
  const {features,snapshot_at}: { features: SnapshotFeature[]; snapshot_at?: string } = JSON.parse(file);
  const snapshotAt=snapshot_at??"2026-11-28T09:23:39Z";
  const points = new Map<string, Point>();
  const edges: Edge[] = features.map(({geometry, properties: e}) => {
    const from = String(e.from_node_id), to = String(e.to_node_id);
    for (const [i, id] of [from, to].entries()) {
      if (!points.has(id)) points.set(id, {
        id, position: geometry.coordinates[i], name: "OSM 노드 " + id, kind: "node",
        source: e.source, status: "unverified",
      });
    }
    return {
      id: e.edge_id, from, to, highway: e.highway, distance: e.distance_m, source: e.source,
      wheelchair: e.wheelchair === "yes" ? true : e.wheelchair === "no" ? false : null,
      slope: e.slope === "unknown" ? null : e.slope, access: e.pedestrian_access,
      tags: e.osm_tags, status: "unverified", snapshotAt,
    };
  });
  return { mode: "snapshot", reason, points: [...points.values()], edges };
}

// Approved field-survey data is added at request time, so approvals show up without a redeploy.
async function respondWith(network: Network) {
  const survey = await approvedSurvey();
  return Response.json(survey ? mergeSurvey(network, survey, new Date()) : network);
}

export async function GET() {
  try {
    return await respondWith(await remote());
  } catch (error) {
    const reason = error instanceof Error && error.message.startsWith("Supabase")
      ? error.message : "Supabase 지도 데이터에 연결할 수 없습니다.";
    try { return await respondWith(await snapshot(reason)); }
    catch { return Response.json({error: reason + " 로컬 보행 데이터도 읽지 못했습니다."}, {status: 503}); }
  }
}
