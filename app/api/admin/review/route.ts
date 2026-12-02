import { guard, reply } from "../../../admin/guard.ts";
import { AdminError, review, surveyTables, type Decision, type SurveyTarget } from "../../../admin/survey-db.ts";

export async function POST(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  let input: { target?: unknown; id?: unknown; decision?: unknown; reason?: unknown };
  try {
    input = await request.json();
  } catch {
    return reply({ error: "잘못된 요청입니다." }, 400);
  }
  const target = input.target as SurveyTarget;
  const id = Number(input.id);
  const decision = input.decision as Decision;
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) || null : null;
  if (typeof input.target !== "string" || !Object.hasOwn(surveyTables, target) || !Number.isSafeInteger(id) || id <= 0 ||
      !["verified", "rejected"].includes(decision))
    return reply({ error: "잘못된 요청입니다." }, 400);
  if (decision === "rejected" && !reason) return reply({ error: "반려 사유를 입력해 주세요." }, 400);
  try {
    return reply({ row: await review(target, id, decision, checked.reviewer, reason) });
  } catch (error) {
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    return reply({ error: "처리하지 못했습니다." }, 500);
  }
}
