// Date display for the approval screen, so a reviewer (or anyone later) can see how old a record is.
export const STALE_DAYS = 180;

const kst = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

function parse(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

/** "2026. 12. 02. 14:30" in Korea time, or null when the value is missing or invalid. */
export function formatKst(value: unknown) {
  const time = parse(value);
  return time === null ? null : kst.format(new Date(time));
}

/** Whole days between a date and now (never negative), or null. */
export function ageDays(value: unknown, now = new Date()) {
  const time = parse(value);
  return time === null ? null : Math.max(0, Math.floor((now.getTime() - time) / 86_400_000));
}

export function ageText(value: unknown, now = new Date()) {
  const days = ageDays(value, now);
  if (days === null) return null;
  if (days < 1) return "오늘";
  if (days < 60) return days + "일 전";
  if (days < 730) return Math.floor(days / 30) + "개월 전";
  return Math.floor(days / 365) + "년 전";
}

export const isStale = (value: unknown, now = new Date()) => (ageDays(value, now) ?? 0) >= STALE_DAYS;
