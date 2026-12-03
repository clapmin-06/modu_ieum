import assert from "node:assert/strict";
import test from "node:test";
import { ageDays, ageText, formatKst, isStale, STALE_DAYS } from "../app/admin/format.ts";

const now = new Date("2026-12-02T12:00:00Z");

test("formats timestamps in Korea time and tolerates missing values", () => {
  assert.equal(formatKst("2026-12-02T05:30:00Z"), "2026. 12. 02. 14:30");
  assert.equal(formatKst(null), null);
  assert.equal(formatKst(undefined), null);
  assert.equal(formatKst(""), null);
  assert.equal(formatKst("garbage"), null);
});

test("age text grows from days to months to years", () => {
  assert.equal(ageText("2026-12-02T01:00:00Z", now), "오늘");
  assert.equal(ageText("2026-11-22T12:00:00Z", now), "10일 전");
  assert.equal(ageText("2026-06-04T12:00:00Z", now), "6개월 전");
  assert.equal(ageText("2023-12-02T12:00:00Z", now), "3년 전");
  assert.equal(ageText(null, now), null);
  assert.equal(ageDays("2026-12-05T12:00:00Z", now), 0, "a future date never gives a negative age");
});

test("old surveys are flagged as possibly out of date; unknown dates are not", () => {
  assert.equal(STALE_DAYS, 180);
  assert.equal(isStale("2026-06-10T12:00:00Z", now), false);
  assert.equal(isStale("2026-05-01T12:00:00Z", now), true);
  assert.equal(isStale(null, now), false);
});
