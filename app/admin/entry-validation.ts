// Pure validation for admin data entry. No I/O, so it can be unit-tested. Every row built here starts
// unverified (the DB default); this module never sets a verification status.
export class ValidationError extends Error {}
type Raw = Record<string, unknown>;

const fail = (message: string): never => { throw new ValidationError(message); };
const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

function text(raw: Raw, key: string, label: string, max: number, required = false) {
  const value = str(raw[key]);
  if (!value) return required ? fail(label + "을(를) 입력해 주세요.") : null;
  if (value.length > max) fail(label + "은(는) " + max + "자 이하로 입력해 주세요.");
  return value;
}
function number(raw: Raw, key: string, label: string, min: number, max: number, opts: { integer?: boolean; exclusiveMin?: boolean; required?: boolean } = {}) {
  const value = str(raw[key]);
  if (!value) return opts.required ? fail(label + "을(를) 입력해 주세요.") : null;
  const n = Number(value);
  if (!Number.isFinite(n) || (opts.integer && !Number.isInteger(n))) fail(label + "은(는) 숫자로 입력해 주세요.");
  if (n > max || (opts.exclusiveMin ? n <= min : n < min)) fail(label + " 값이 범위를 벗어났습니다.");
  return n;
}
function choice<T extends string>(raw: Raw, key: string, label: string, options: readonly T[]) {
  const value = str(raw[key]);
  return (options as readonly string[]).includes(value) ? (value as T) : fail(label + " 값이 올바르지 않습니다.");
}
function tri(raw: Raw, key: string, label: string) {
  const value = str(raw[key]);
  if (value === "") return null;
  if (value === "true") return true;
  if (value === "false") return false;
  return fail(label + " 값이 올바르지 않습니다.");
}
function id(raw: Raw, key: string, label: string) {
  return number(raw, key, label, 0, Number.MAX_SAFE_INTEGER, { integer: true, exclusiveMin: true, required: true }) as number;
}

const levelPattern = /^-?\d{1,2}$/;
function level(value: string, label: string) {
  if (!levelPattern.test(value)) fail(label + "은(는) -1, 0, 1 같은 층 번호로 입력해 주세요.");
  return value;
}

export const nodeKinds = ["entrance", "junction", "door", "elevator_landing", "stairs_end", "ramp_end"] as const;
export const edgeKinds = ["corridor", "door", "elevator", "ramp", "steps", "connector"] as const;
export const accessPolicies = ["public", "customers", "permit_required", "staff_only", "closed", "unknown"] as const;
export const elevatorStatuses = ["operational", "out_of_service", "restricted_hours", "unknown"] as const;
export const targetTypes = ["site", "node", "edge"] as const;
export const sourceTypes = ["field", "user_report"] as const;
export const evidenceLevels = ["measured", "recorded", "estimated", "inferred"] as const;

/** "37.5649, 126.9388" (latitude, longitude). Bounded to Korea so a swapped pair is caught. */
export function parseCoordinates(input: string) {
  const parts = input.trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length !== 2) return fail("좌표는 '위도, 경도' 형식으로 입력해 주세요. 예: 37.5649, 126.9388");
  const [latitude, longitude] = parts.map(Number);
  if (![latitude, longitude].every(Number.isFinite)) return fail("좌표는 숫자로 입력해 주세요.");
  if (latitude >= 124 && latitude <= 132 && longitude >= 33 && longitude <= 39)
    return fail("위도와 경도의 순서가 바뀐 것 같습니다. '위도, 경도' 순서로 입력해 주세요.");
  if (latitude < 33 || latitude > 39 || longitude < 124 || longitude > 132) return fail("좌표가 한국 범위를 벗어났습니다.");
  return { latitude, longitude };
}

export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

export function parseSite(raw: Raw) {
  return { name: text(raw, "name", "장소 이름", 80, true)!, description: text(raw, "description", "설명", 500) };
}

export function parseNode(raw: Raw) {
  return {
    site_id: id(raw, "site_id", "조사 장소"),
    kind: choice(raw, "kind", "노드 종류", nodeKinds),
    name: text(raw, "name", "이름", 80),
    ...parseCoordinates(str(raw.coordinates)),
    level: level(str(raw.level), "층"),
    osm_node_id: number(raw, "osm_node_id", "OSM 노드 ID", 0, Number.MAX_SAFE_INTEGER, { integer: true, exclusiveMin: true }),
    opening_hours: text(raw, "opening_hours", "운영시간", 100),
    access_policy: choice(raw, "access_policy", "출입 정책", accessPolicies),
  };
}

export function parseEdge(raw: Raw) {
  const kind = choice(raw, "kind", "구간 종류", edgeKinds);
  const from = id(raw, "from_node_id", "시작 노드"), to = id(raw, "to_node_id", "끝 노드");
  if (from === to) fail("시작 노드와 끝 노드는 달라야 합니다.");
  const edge = {
    site_id: id(raw, "site_id", "조사 장소"), from_node_id: from, to_node_id: to, kind,
    distance_m: number(raw, "distance_m", "거리(m)", 0, 5000, { exclusiveMin: true }),
    wheelchair_passable: tri(raw, "wheelchair_passable", "휠체어 통행 가능 여부"),
    width_m: number(raw, "width_m", "폭(m)", 0, 10, { exclusiveMin: true }),
    threshold_height_m: number(raw, "threshold_height_m", "문턱 높이(m)", 0, 1),
    slope_percent: number(raw, "slope_percent", "경사(%)", -100, 100),
    step_count: number(raw, "step_count", "계단 수", 0, 500, { integer: true }),
    surface: text(raw, "surface", "바닥 재질", 40),
    one_way: tri(raw, "one_way", "단방향 여부") ?? false,
  };
  let elevator = null;
  if (kind === "elevator") {
    const levels = [...new Set(str(raw.levels_served).split(/[,;\s]+/).filter(Boolean).map(value => level(value, "연결 층")))];
    if (levels.length < 2) fail("승강기가 연결하는 층을 2개 이상 입력해 주세요. 예: -1, 1");
    elevator = {
      levels_served: levels,
      car_width_m: number(raw, "car_width_m", "승강기 내부 폭(m)", 0, 5, { exclusiveMin: true }),
      car_depth_m: number(raw, "car_depth_m", "승강기 내부 깊이(m)", 0, 5, { exclusiveMin: true }),
      door_width_m: number(raw, "door_width_m", "승강기 문 폭(m)", 0, 5, { exclusiveMin: true }),
      operational_status: choice(raw, "operational_status", "운행 상태", elevatorStatuses),
      operating_hours: text(raw, "operating_hours", "승강기 이용 시간", 100),
      braille_buttons: tri(raw, "braille_buttons", "점자 버튼"),
      voice_announcement: tri(raw, "voice_announcement", "음성 안내"),
      requires_permit: tri(raw, "requires_permit", "출입증 필요 여부"),
    };
  }
  return { edge, elevator };
}

export function parseObservation(raw: Raw, now = new Date()) {
  const observed = new Date(str(raw.observed_at));
  if (!Number.isFinite(observed.getTime())) fail("확인한 일시를 입력해 주세요.");
  if (observed.getTime() > now.getTime() + 24 * 3600_000) fail("확인한 일시가 미래입니다.");
  const sourceType = choice(raw, "source_type", "출처 유형", sourceTypes);
  const evidenceLevel = choice(raw, "evidence_level", "근거 수준", evidenceLevels);
  if (sourceType === "user_report" && evidenceLevel === "measured") fail("제보는 '실측'으로 기록할 수 없습니다.");
  const attribute = text(raw, "attribute", "속성", 40, true)!;
  if (!/^[a-z][a-z0-9_]*$/.test(attribute)) fail("속성은 영문 소문자와 밑줄만 사용해 주세요. 예: kerb, width, elevator_operation");
  return {
    site_id: id(raw, "site_id", "조사 장소"),
    target_type: choice(raw, "target_type", "대상 종류", targetTypes),
    target_id: id(raw, "target_id", "대상"),
    attribute, value: text(raw, "value", "값", 200, true)!, unit: text(raw, "unit", "단위", 20),
    observed_at: observed.toISOString(), source_type: sourceType, evidence_level: evidenceLevel,
    method: text(raw, "method", "확인 방법", 40, true)!, note: text(raw, "note", "메모", 500),
  };
}
