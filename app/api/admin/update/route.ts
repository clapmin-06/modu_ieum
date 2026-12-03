import { guard, reply } from "../../../admin/guard.ts";
import { distanceMeters, parseEdge, parseNode, parseSite, ValidationError } from "../../../admin/entry-validation.ts";
import { AdminError, updateEdge, updateNode, updateSite } from "../../../admin/survey-db.ts";

// Edits a pending (unverified) row. Same validation as creation; status and site cannot be changed here.
export async function POST(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  let input: Record<string, unknown>;
  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    input = body as Record<string, unknown>;
  } catch {
    return reply({ error: "잘못된 요청입니다." }, 400);
  }
  const id = Number(input.id);
  if (!Number.isSafeInteger(id) || id <= 0) return reply({ error: "잘못된 요청입니다." }, 400);
  try {
    // Rows without a survey date (e.g. seeded from OSM) may stay without one when edited.
    const dateOptional = true;
    switch (input.entry) {
      case "site": return reply({ row: await updateSite(id, parseSite(input)) });
      case "node": return reply({ row: await updateNode(id, parseNode(input, new Date(), dateOptional)) });
      case "edge": return reply({ row: await updateEdge(id, parseEdge(input, new Date(), dateOptional), distanceMeters) });
      default: return reply({ error: "알 수 없는 입력 종류입니다." }, 400);
    }
  } catch (error) {
    if (error instanceof ValidationError) return reply({ error: error.message }, 400);
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    // Name and message only: never request headers or keys.
    console.error("[admin/update]", error instanceof Error ? error.name + ": " + error.message : "unknown error");
    return reply({ error: "저장하지 못했습니다." }, 500);
  }
}
