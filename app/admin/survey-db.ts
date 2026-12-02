// Server-only access to the survey tables with the Supabase service key. Never import from client code.
export const surveyTables = {
  sites: { table: "moduieum_survey_sites", id: "site_id" },
  nodes: { table: "moduieum_survey_nodes", id: "node_id" },
  edges: { table: "moduieum_survey_edges", id: "edge_id" },
  observations: { table: "moduieum_survey_observations", id: "observation_id" },
} as const;
export type SurveyTarget = keyof typeof surveyTables;
export type Decision = "verified" | "rejected";
export type Row = Record<string, unknown>;

export class AdminError extends Error {
  constructor(message: string, readonly status = 500) {
    super(message);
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

// Puts a rejected row back in the pending queue. Verified rows are never touched here.
// Logged as "revoked" (the rejection is revoked), which the review log's decision check already allows.
export async function restore(target: SurveyTarget, id: number, reviewer: string, reason: string | null) {
  const { table, id: column } = surveyTables[target];
  const current = await rest<Row[]>(table, { select: "verification_status", [column]: "eq." + id });
  if (!current.length) throw new AdminError("대상을 찾을 수 없습니다.", 404);
  if (current[0].verification_status !== "rejected") throw new AdminError("반려된 항목만 복원할 수 있습니다.", 409);
  const updated = await rest<Row[]>(table, { [column]: "eq." + id, verification_status: "eq.rejected" }, {
    method: "PATCH", body: { verification_status: "unverified", reviewed_by: null, reviewed_at: null },
  });
  if (!updated.length) throw new AdminError("이미 처리된 항목입니다.", 409);
  try {
    await rest("moduieum_survey_reviews", {}, { method: "POST", body: {
      target_table: target, target_id: id, decision: "revoked", reviewer, reason: "반려 취소" + (reason ? ": " + reason : "") } });
  } catch {
    throw new AdminError("상태는 복원됐지만 검토 로그 기록에 실패했습니다. 수동으로 확인해 주세요.", 500);
  }
  return updated[0];
}

// ---- data entry ----
type Haversine = { latitude: number; longitude: number };
export type SurveyIndex = {
  sites: { site_id: number; name: string; verification_status: string }[];
  nodes: { node_id: number; site_id: number; kind: string; name: string | null; level: string; verification_status: string }[];
  edges: { edge_id: number; site_id: number; kind: string; from_node_id: number; to_node_id: number; verification_status: string }[];
};

export async function surveyIndex(): Promise<SurveyIndex> {
  const [sites, nodes, edges] = await Promise.all([
    rest<SurveyIndex["sites"]>(surveyTables.sites.table, { select: "site_id,name,verification_status", order: "site_id.asc", limit: "1000" }),
    rest<SurveyIndex["nodes"]>(surveyTables.nodes.table, { select: "node_id,site_id,kind,name,level,verification_status", order: "node_id.asc", limit: "1000" }),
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

export async function createObservation(row: { site_id: number; target_type: "site" | "node" | "edge"; target_id: number } & Record<string, unknown>, observer: string) {
  await mustExist("sites", row.site_id, "조사 장소", "site_id");
  if (row.target_type === "site") {
    if (row.target_id !== row.site_id) throw new AdminError("장소 대상은 선택한 조사 장소여야 합니다.", 400);
  } else {
    const target = await mustExist(row.target_type === "node" ? "nodes" : "edges", row.target_id, "대상", "site_id");
    if (Number(target.site_id) !== row.site_id) throw new AdminError("대상이 선택한 조사 장소에 속해 있지 않습니다.", 400);
  }
  return insert("observations", { ...row, observed_by: observer });
}
