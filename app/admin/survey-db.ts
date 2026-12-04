// Server-only access to the survey tables with the Supabase service key. Never import from client code.
export const surveyTables = {
  sites: { table: "moduieum_survey_sites", id: "site_id" },
  nodes: { table: "moduieum_survey_nodes", id: "node_id" },
  edges: { table: "moduieum_survey_edges", id: "edge_id" },
} as const;
export type SurveyTarget = keyof typeof surveyTables;
export type Decision = "verified" | "rejected";
export type Row = Record<string, unknown>;

export class AdminError extends Error {
  readonly status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

function connection() {
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !key) throw new AdminError("SUPABASE_URL 또는 SUPABASE_SECRET_KEY가 .env.local에 설정되지 않았습니다.", 503);
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password)
    throw new AdminError("SUPABASE_URL 설정을 확인해 주세요.", 503);
  return { endpoint, key };
}

async function rest<T>(path: string, query: Record<string, string>, init: { method?: string; body?: unknown } = {}) {
  const { endpoint, key } = connection();
  const url = new URL("/rest/v1/" + path, endpoint);
  url.search = new URLSearchParams(query).toString();
  const headers: Record<string, string> = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  if (init.method && init.method !== "GET") headers.Prefer = "return=representation";
  const res = await fetch(url, {
    method: init.method ?? "GET", headers, cache: "no-store", redirect: "error",
    body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    if (res.status === 404) throw new AdminError("조사 테이블이 없습니다. 스키마 초안이 아직 적용되지 않았을 수 있습니다.", 503);
    throw new AdminError("Supabase 요청 실패 (HTTP " + res.status + ")", 502);
  }
  return (await res.json()) as T;
}

export async function listPending() {
  const result = {} as Record<SurveyTarget, Row[]>;
  for (const target of Object.keys(surveyTables) as SurveyTarget[]) {
    const { table, id } = surveyTables[target];
    result[target] = await rest<Row[]>(table, { select: "*", verification_status: "eq.unverified", order: id + ".asc", limit: "100" });
  }
  return result;
}

export type RejectedRow = { row: Row; reason: string | null; reviewer: string | null };

export async function listRejected() {
  const result = {} as Record<SurveyTarget, RejectedRow[]>;
  // Newest rejection first, so the first log entry we see for a target is its latest reason.
  const log = await rest<{ target_table: string; target_id: number; reason: string | null; reviewer: string }[]>(
    "moduieum_survey_reviews", { select: "target_table,target_id,reason,reviewer", decision: "eq.rejected", order: "review_id.desc", limit: "500" });
  for (const target of Object.keys(surveyTables) as SurveyTarget[]) {
    const { table, id } = surveyTables[target];
    const rows = await rest<Row[]>(table, { select: "*", verification_status: "eq.rejected", order: "reviewed_at.desc", limit: "100" });
    result[target] = rows.map(row => {
      const entry = log.find(item => item.target_table === target && Number(item.target_id) === Number(row[id]));
      return { row, reason: entry?.reason ?? null, reviewer: entry?.reviewer ?? null };
    });
  }
  return result;
}

async function statusOf(target: SurveyTarget, id: number) {
  const { table, id: column } = surveyTables[target];
  const rows = await rest<Row[]>(table, { select: "verification_status", [column]: "eq." + id });
  return rows[0]?.verification_status as string | undefined;
}

// Approval order is site -> nodes -> edges, so an approved row never points at an unapproved one.
async function requireParentsVerified(target: SurveyTarget, row: Row) {
  if (target === "nodes" && (await statusOf("sites", Number(row.site_id))) !== "verified")
    throw new AdminError("먼저 이 노드가 속한 조사 장소(site)를 승인해야 합니다.", 409);
  if (target === "edges") {
    for (const key of ["from_node_id", "to_node_id"] as const)
      if ((await statusOf("nodes", Number(row[key]))) !== "verified")
        throw new AdminError("먼저 이 구간의 양 끝 노드(" + key + ")를 승인해야 합니다.", 409);
  }
}

export async function review(target: SurveyTarget, id: number, decision: Decision, reviewer: string, reason: string | null) {
  const { table, id: column } = surveyTables[target];
  const current = await rest<Row[]>(table, { select: "*", [column]: "eq." + id });
  if (!current.length) throw new AdminError("대상을 찾을 수 없습니다.", 404);
  if (current[0].verification_status !== "unverified") throw new AdminError("이미 처리된 항목입니다.", 409);
  if (decision === "verified") await requireParentsVerified(target, current[0]);
  const updated = await rest<Row[]>(table, { [column]: "eq." + id, verification_status: "eq.unverified" }, {
    method: "PATCH",
    body: { verification_status: decision, reviewed_by: reviewer, reviewed_at: new Date().toISOString() },
  });
  if (!updated.length) throw new AdminError("이미 처리된 항목입니다.", 409);
  try {
    await rest("moduieum_survey_reviews", {}, { method: "POST", body: { target_table: target, target_id: id, decision, reviewer, reason } });
  } catch {
    throw new AdminError("상태는 변경됐지만 검토 로그 기록에 실패했습니다. 수동으로 확인해 주세요.", 500);
  }
  return updated[0];
}

export async function listApproved() {
  const result = {} as Record<SurveyTarget, Row[]>;
  for (const target of Object.keys(surveyTables) as SurveyTarget[]) {
    const { table, id } = surveyTables[target];
    result[target] = await rest<Row[]>(table, { select: "*", verification_status: "eq.verified", order: id + ".asc", limit: "100" });
  }
  return result;
}

// Puts a rejected or approved row back in the pending queue (to reconsider or edit it).
// An approved row leaves public routing as soon as it is pending again.
// Logged as "revoked", which the review log's decision check already allows.
export async function restore(target: SurveyTarget, id: number, reviewer: string, reason: string | null) {
  const { table, id: column } = surveyTables[target];
  const current = await rest<Row[]>(table, { select: "verification_status", [column]: "eq." + id });
  if (!current.length) throw new AdminError("대상을 찾을 수 없습니다.", 404);
  const from = String(current[0].verification_status);
  if (from !== "rejected" && from !== "verified") throw new AdminError("이미 승인 대기 상태입니다.", 409);
  const updated = await rest<Row[]>(table, { [column]: "eq." + id, verification_status: "eq." + from }, {
    method: "PATCH", body: { verification_status: "unverified", reviewed_by: null, reviewed_at: null },
  });
  if (!updated.length) throw new AdminError("이미 처리된 항목입니다.", 409);
  try {
    await rest("moduieum_survey_reviews", {}, { method: "POST", body: {
      target_table: target, target_id: id, decision: "revoked", reviewer, reason: (from === "verified" ? "승인 취소" : "반려 취소") + (reason ? ": " + reason : "") } });
  } catch {
    throw new AdminError("상태는 복원됐지만 검토 로그 기록에 실패했습니다. 수동으로 확인해 주세요.", 500);
  }
  return updated[0];
}

// ---- data entry ----
type Haversine = { latitude: number; longitude: number };
export type SurveyIndex = {
  sites: { site_id: number; name: string; verification_status: string }[];
  nodes: { node_id: number; site_id: number; kind: string; name: string | null; level: string; latitude: number; longitude: number; verification_status: string }[];
  edges: { edge_id: number; site_id: number; kind: string; from_node_id: number; to_node_id: number; verification_status: string }[];
};

export async function surveyIndex(): Promise<SurveyIndex> {
  const [sites, nodes, edges] = await Promise.all([
    rest<SurveyIndex["sites"]>(surveyTables.sites.table, { select: "site_id,name,verification_status", order: "site_id.asc", limit: "1000" }),
    rest<SurveyIndex["nodes"]>(surveyTables.nodes.table, { select: "node_id,site_id,kind,name,level,latitude,longitude,verification_status", order: "node_id.asc", limit: "1000" }),
    rest<SurveyIndex["edges"]>(surveyTables.edges.table, { select: "edge_id,site_id,kind,from_node_id,to_node_id,verification_status", order: "edge_id.asc", limit: "1000" }),
  ]);
  return { sites, nodes, edges };
}

async function insert(target: SurveyTarget | "elevators", body: unknown) {
  const table = target === "elevators" ? "moduieum_survey_elevators" : surveyTables[target].table;
  const rows = await rest<Row[]>(table, {}, { method: "POST", body });
  return rows[0];
}
async function mustExist(target: SurveyTarget, id: number, label: string, select: string) {
  const { table, id: column } = surveyTables[target];
  const rows = await rest<Row[]>(table, { select, [column]: "eq." + id });
  if (!rows.length) throw new AdminError(label + "을(를) 찾을 수 없습니다.", 404);
  return rows[0];
}

export async function createSite(row: { name: string; description: string | null }) {
  return insert("sites", row);
}

export async function createNode(row: { site_id: number } & Record<string, unknown>) {
  await mustExist("sites", row.site_id, "조사 장소", "site_id");
  return insert("nodes", row);
}

export async function createEdge(input: {
  edge: { site_id: number; from_node_id: number; to_node_id: number; distance_m: number | null } & Record<string, unknown>;
  elevator: Record<string, unknown> | null;
}, distance: (a: Haversine, b: Haversine) => number) {
  const { edge, elevator } = input;
  const from = await mustExist("nodes", edge.from_node_id, "시작 노드", "site_id,latitude,longitude");
  const to = await mustExist("nodes", edge.to_node_id, "끝 노드", "site_id,latitude,longitude");
  if (Number(from.site_id) !== edge.site_id || Number(to.site_id) !== edge.site_id)
    throw new AdminError("두 노드는 선택한 조사 장소에 속해 있어야 합니다.", 400);
  let meters = edge.distance_m;
  if (meters === null) {
    meters = Math.round(distance(from as unknown as Haversine, to as unknown as Haversine) * 100) / 100;
    if (!(meters > 0)) throw new AdminError("두 노드 좌표가 같아 거리를 계산할 수 없습니다. 거리를 직접 입력해 주세요.", 400);
  }
  const created = await insert("edges", { ...edge, distance_m: meters });
  if (elevator) {
    try {
      await insert("elevators", { ...elevator, edge_id: created.edge_id });
    } catch {
      throw new AdminError("구간 #" + created.edge_id + "은 저장됐지만 승강기 정보 저장에 실패했습니다. 해당 구간을 반려하고 다시 입력해 주세요.", 500);
    }
  }
  return created;
}

// ---- photos (private Storage bucket "survey-photos"), attached directly to a site, node or edge ----
const BUCKET = "survey-photos";
const SIGNED_URL_SECONDS = 600;
export type PhotoTarget = "site" | "node" | "edge";
const photoTargets = {
  site: { group: "sites", column: "site_id", label: "조사 장소" },
  node: { group: "nodes", column: "node_id", label: "노드" },
  edge: { group: "edges", column: "edge_id", label: "구간" },
} as const;
export const isPhotoTarget = (value: unknown): value is PhotoTarget => typeof value === "string" && Object.hasOwn(photoTargets, value);
export type Photo = { id: number; url: string | null; published: boolean };

/** Publishing records that a reviewer looked at the photo and saw no faces or licence plates. */
export async function setPhotoPublished(id: number, published: boolean) {
  const rows = await rest<Row[]>("moduieum_survey_photos", { photo_id: "eq." + id },
    { method: "PATCH", body: { faces_or_plates_checked: published } });
  if (!rows.length) throw new AdminError("사진을 찾을 수 없습니다.", 404);
}

async function storage(path: string, init: { method: string; body?: BodyInit; headers?: Record<string, string> }) {
  const { endpoint, key } = connection();
  const headers: Record<string, string> = { apikey: key, ...init.headers };
  if (key.startsWith("eyJ")) headers.Authorization = "Bearer " + key;
  return fetch(new URL("/storage/v1/" + path, endpoint), {
    method: init.method, headers, body: init.body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
  });
}

export async function uploadPhoto(target: PhotoTarget, id: number, photo: { data: Uint8Array; sha256: string }, maxPhotos: number) {
  const { group, column, label } = photoTargets[target];
  const owner = await mustExist(group, id, label, "verification_status");
  if (owner.verification_status === "rejected") throw new AdminError("반려된 항목에는 사진을 추가할 수 없습니다.", 409);
  const existing = await rest<Row[]>("moduieum_survey_photos", { select: "sha256", [column]: "eq." + id, limit: "100" });
  if (existing.some(row => row.sha256 === photo.sha256)) throw new AdminError("이미 올린 사진입니다.", 409);
  if (existing.length >= maxPhotos) throw new AdminError(label + " 하나에는 사진을 " + maxPhotos + "장까지 올릴 수 있습니다.", 409);
  const path = target + "-" + id + "/" + photo.sha256 + ".jpg";
  const res = await storage("object/" + BUCKET + "/" + path, {
    method: "POST", headers: { "Content-Type": "image/jpeg", "x-upsert": "false" },
    body: new Blob([new Uint8Array(photo.data)], { type: "image/jpeg" }),
  });
  if (!res.ok) {
    if (res.status === 404 || /bucket/i.test(await res.text().catch(() => "")))
      throw new AdminError("사진 저장소(survey-photos)가 없습니다. 사진 마이그레이션을 적용했는지 확인해 주세요.", 503);
    throw new AdminError("사진을 저장하지 못했습니다 (HTTP " + res.status + ").", 502);
  }
  try {
    const rows = await rest<Row[]>("moduieum_survey_photos", {}, { method: "POST", body: {
      [column]: id, storage_path: path, location_stripped: true, byte_size: photo.data.length, sha256: photo.sha256 } });
    return rows[0];
  } catch {
    await storage("object/" + BUCKET + "/" + path, { method: "DELETE" }).catch(() => undefined); // best-effort cleanup
    throw new AdminError("사진 정보를 기록하지 못해 업로드를 취소했습니다. 마이그레이션 적용 여부를 확인해 주세요.", 502);
  }
}

async function signPaths(paths: string[]) {
  const urls = new Map<string, string | null>();
  if (!paths.length) return urls;
  const { endpoint } = connection();
  const res = await storage("object/sign/" + BUCKET, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: SIGNED_URL_SECONDS, paths }),
  });
  if (!res.ok) throw new AdminError("사진 링크를 만들지 못했습니다 (HTTP " + res.status + ").", 502);
  for (const item of (await res.json()) as { path?: string; signedURL?: string | null }[])
    if (item.path) urls.set(item.path, item.signedURL ? new URL("/storage/v1" + item.signedURL, endpoint).toString() : null);
  return urls;
}

/** Photos for the approval screen, keyed "site:3", "node:12", "edge:7", each with a short-lived link. */
export async function loadPhotos(): Promise<Record<string, Photo[]>> {
  const photos = await rest<{ photo_id: number; site_id: number | null; node_id: number | null; edge_id: number | null; storage_path: string; faces_or_plates_checked: boolean }[]>(
    "moduieum_survey_photos", { select: "photo_id,site_id,node_id,edge_id,storage_path,faces_or_plates_checked", order: "photo_id.asc", limit: "2000" });
  let urls = new Map<string, string | null>();
  try {
    urls = await signPaths(photos.slice(0, 300).map(photo => photo.storage_path));
  } catch {
    // The screen still works without thumbnails; photos just show as unavailable.
  }
  const result: Record<string, Photo[]> = {};
  for (const photo of photos) {
    const key = photo.site_id ? "site:" + photo.site_id : photo.node_id ? "node:" + photo.node_id : photo.edge_id ? "edge:" + photo.edge_id : null;
    if (key) (result[key] ??= []).push({ id: photo.photo_id, url: urls.get(photo.storage_path) ?? null, published: photo.faces_or_plates_checked === true });
  }
  return result;
}

// ---- editing pending rows ----
export type EditTarget = "sites" | "nodes" | "edges";
export const isEditTarget = (value: unknown): value is EditTarget => value === "sites" || value === "nodes" || value === "edges";
const notPending = "승인 대기 상태인 항목만 수정할 수 있습니다.";

export async function getPending(target: EditTarget, id: number) {
  const row = await mustExist(target, id, "수정할 항목", "*");
  if (row.verification_status !== "unverified") throw new AdminError(notPending, 409);
  let elevator: Row | null = null;
  if (target === "edges" && row.kind === "elevator")
    elevator = (await rest<Row[]>("moduieum_survey_elevators", { select: "*", edge_id: "eq." + id }))[0] ?? null;
  return { row, elevator };
}

// The status filter makes sure a row approved in the meantime is never overwritten.
async function patchPending(target: EditTarget, id: number, body: Row) {
  const { table, id: column } = surveyTables[target];
  const rows = await rest<Row[]>(table, { [column]: "eq." + id, verification_status: "eq.unverified" }, { method: "PATCH", body });
  if (!rows.length) throw new AdminError(notPending, 409);
  return rows[0];
}

export async function updateSite(id: number, row: { name: string; description: string | null }) {
  await getPending("sites", id);
  return patchPending("sites", id, row);
}

/** `fields` never moves a node to another site and never changes its status. */
export async function updateNode(id: number, fields: Row) {
  const { row: current } = await getPending("nodes", id);
  const body: Row = { ...fields, site_id: current.site_id };
  // "unknown" must be able to clear an earlier yes/no; skip only if the column does not exist yet.
  if ("wheelchair_passable" in current) body.wheelchair_passable = fields.wheelchair_passable ?? null;
  if (body.observed_at === null) delete body.observed_at;
  return patchPending("nodes", id, body);
}

export async function updateEdge(id: number, input: {
  edge: { from_node_id: number; to_node_id: number; kind: string; distance_m: number | null } & Record<string, unknown>;
  elevator: Record<string, unknown> | null;
}, distance: (a: Haversine, b: Haversine) => number) {
  const { row: current, elevator: currentElevator } = await getPending("edges", id);
  const { edge, elevator } = input;
  if ((current.kind === "elevator") !== (edge.kind === "elevator"))
    throw new AdminError("승강기와 다른 종류 사이는 바꿀 수 없습니다. 이 구간을 반려하고 새로 입력해 주세요.", 400);
  const from = await mustExist("nodes", edge.from_node_id, "시작 노드", "site_id,latitude,longitude");
  const to = await mustExist("nodes", edge.to_node_id, "끝 노드", "site_id,latitude,longitude");
  if (Number(from.site_id) !== Number(current.site_id) || Number(to.site_id) !== Number(current.site_id))
    throw new AdminError("두 노드는 같은 조사 장소에 속해 있어야 합니다.", 400);
  let meters = edge.distance_m;
  if (meters === null) {
    meters = Math.round(distance(from as unknown as Haversine, to as unknown as Haversine) * 100) / 100;
    if (!(meters > 0)) throw new AdminError("두 노드 좌표가 같아 거리를 계산할 수 없습니다. 거리를 직접 입력해 주세요.", 400);
  }
  const body: Row = { ...edge, distance_m: meters, site_id: current.site_id };
  if (body.observed_at === null) delete body.observed_at;
  const updated = await patchPending("edges", id, body);
  if (elevator) {
    if (currentElevator) await rest("moduieum_survey_elevators", { edge_id: "eq." + id }, { method: "PATCH", body: elevator });
    else await insert("elevators", { ...elevator, edge_id: id });
  }
  return updated;
}
