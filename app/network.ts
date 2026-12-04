export type Position = [longitude: number, latitude: number];
export type Tags = Record<string, string | undefined>;
export type Point = {
  id: string; position: Position; name: string; source: string;
  kind: "node" | "building"; status?: string; tags?: Tags;
};
export type Edge = {
  id: string; from: string; to: string; highway: string; source: string; distance: number;
  wheelchair: boolean | null; slope: string | number | null;
  access: string; tags: Tags; status?: string; snapshotAt?: string; parentEdgeId?:string;
};
export type Network = {
  mode: "supabase" | "snapshot"; reason?: string;
  points: Point[]; edges: Edge[];
};
export const CENTER: Position = [126.9386, 37.5658];
export const lanes = {
  walk: { label: "일반 보행로", color: "#087e67" },
  steps: { label: "계단", color: "#be4d31" },
  unknown: { label: "접근성 미확인", color: "#7189a9" },
};
export function lane(edge: Edge): keyof typeof lanes {
  return edge.highway === "steps" ? "steps" : edge.wheelchair === null ? "unknown" : "walk";
}
export const types: Record<string, string> = {
  steps: "계단", footway: "보행로", path: "소로", pedestrian: "보행자 도로",
  corridor: "복도", elevator: "승강기", sidewalk: "인도", track: "작은 길",
  service: "서비스 도로", living_street: "생활도로", residential: "주거 도로",
};
export const accessLabels: Record<string, string> = {
  yes: "통행 가능", permissive: "조건부 통행 가능", prohibited: "통행 금지",
  restricted: "통행 제한", service_review: "통행 조건 확인 필요",
  untagged_review: "보행 허용 미확인", conditional_review: "조건 확인 필요",
  designated: "지정 통행로", official: "공식 통행로",
};

export function nearest(points: Point[], [x, y]: Position, meters = 14) {
  let best: Point | undefined;
  let limit = meters ** 2;
  for (const point of points) {
    if (point.kind !== "node") continue;
    const d = ((point.position[0] - x) * 88_000) ** 2 + ((point.position[1] - y) * 111_000) ** 2;
    if (d < limit) { best = point; limit = d; }
  }
  return best;
}
