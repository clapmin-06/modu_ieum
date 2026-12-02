import { guard, reply } from "../../../admin/guard.ts";
import { AdminError, restore, surveyTables, type SurveyTarget } from "../../../admin/survey-db.ts";

export async function POST(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  let input: { target?: unknown; id?: unknown; reason?: unknown };
  try {
    input = await request.json();
  } catch {
    return reply({ error: "잘못된 요청입니다." }, 400);
  }
  const target = input.target as SurveyTarget;
  const id = Number(input.id);
  const reason = typeof input.reason === "string" ? input.reason.trim().slice(0, 500) || null : null;
  if (typeof input.target !== "string" || !Object.hasOwn(surveyTables, target) || !Number.isSafeInteger(id) || id <= 0)
    return reply({ error: "잘못된 요청입니다." }, 400);
  try {
    return reply({ row: await restore(target, id, checked.reviewer, reason) });
  } catch (error) {
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    return reply({ error: "처리하지 못했습니다." }, 500);
  }
}
