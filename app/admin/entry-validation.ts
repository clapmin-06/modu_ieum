// Pure validation for admin data entry. No I/O, so it can be unit-tested. Every row built here starts
// unverified (the DB default); this module never sets a verification status.
import { entranceOpening } from "../entrance-evidence.ts";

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

/** Date the facts were checked on site (datetime-local text). Required, and never in the future. */
function observedAt(raw: Raw, now: Date, optional = false) {
  if (optional && !str(raw.observed_at)) return null;
  const observed = new Date(str(raw.observed_at));
  if (!Number.isFinite(observed.getTime())) fail("조사(확인)한 일시를 입력해 주세요.");
  if (observed.getTime() > now.getTime() + 24 * 3600_000) fail("조사(확인)한 일시가 미래입니다.");
  return observed.toISOString();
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

/** The text form used by the coordinate field (about 1 cm precision); parseCoordinates reads it back. */
export const formatCoordinates = (latitude: number, longitude: number) => latitude.toFixed(7) + ", " + longitude.toFixed(7);

export function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

// An elevator ride has no meaningful walking length, but the table requires a positive distance.
// Routing must treat elevator edges by their kind, not by this placeholder.
export const ELEVATOR_DISTANCE_M = 1;

/** Hours the routing engine cannot read would silently hide the place, so reject them at entry. */
function hours(raw: Raw, key: string, label: string) {
  const value = text(raw, key, label, 100);
  if (value && entranceOpening(value, new Date()) === "unknown")
    fail(label + " 형식을 확인해 주세요. 예: Mo-Fr 07:00-22:00, 07:00-22:00, 24/7");
  return value;
}

export function parseSite(raw: Raw) {
  return { name: text(raw, "name", "장소 이름", 80, true)!, description: text(raw, "description", "설명", 500) };
}

export function parseNode(raw: Raw, now = new Date(), dateOptional = false) {
  const wheelchair = tri(raw, "wheelchair_passable", "휠체어 통행 가능 여부");
  return {
    // Left out when unknown, so entry keeps working on a database without the column yet.
    ...(wheelchair === null ? {} : { wheelchair_passable: wheelchair }),
    site_id: id(raw, "site_id", "조사 장소"),
    kind: choice(raw, "kind", "노드 종류", nodeKinds),
    name: text(raw, "name", "이름", 80),
    ...parseCoordinates(str(raw.coordinates)),
    level: level(str(raw.level), "층"),
    osm_node_id: number(raw, "osm_node_id", "OSM 노드 ID", 0, Number.MAX_SAFE_INTEGER, { integer: true, exclusiveMin: true }),
    opening_hours: hours(raw, "opening_hours", "운영시간"),
    access_policy: choice(raw, "access_policy", "출입 정책", accessPolicies),
    note: text(raw, "note", "메모", 500),
    observed_at: observedAt(raw, now, dateOptional),
  };
}

export function parseEdge(raw: Raw, now = new Date(), dateOptional = false) {
  const kind = choice(raw, "kind", "구간 종류", edgeKinds);
  const from = id(raw, "from_node_id", "시작 노드"), to = id(raw, "to_node_id", "끝 노드");
  if (from === to) fail("시작 노드와 끝 노드는 달라야 합니다.");
  const edge = {
    site_id: id(raw, "site_id", "조사 장소"), from_node_id: from, to_node_id: to, kind,
    distance_m: kind === "elevator" ? ELEVATOR_DISTANCE_M : number(raw, "distance_m", "거리(m)", 0, 5000, { exclusiveMin: true }),
    wheelchair_passable: tri(raw, "wheelchair_passable", "휠체어 통행 가능 여부"),
    width_m: number(raw, "width_m", "폭(m)", 0, 10, { exclusiveMin: true }),
    threshold_height_m: number(raw, "threshold_height_m", "문턱 높이(m)", 0, 1),
    slope_percent: number(raw, "slope_percent", "경사(%)", -100, 100),
    step_count: number(raw, "step_count", "계단 수", 0, 500, { integer: true }),
    surface: text(raw, "surface", "바닥 재질", 40),
    one_way: tri(raw, "one_way", "단방향 여부") ?? false,
    note: text(raw, "note", "메모", 500),
    observed_at: observedAt(raw, now, dateOptional),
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
      operating_hours: hours(raw, "operating_hours", "승강기 이용 시간"),
      braille_buttons: tri(raw, "braille_buttons", "점자 버튼"),
      voice_announcement: tri(raw, "voice_announcement", "음성 안내"),
      requires_permit: tri(raw, "requires_permit", "출입증 필요 여부"),
    };
  }
  return { edge, elevator };
}
