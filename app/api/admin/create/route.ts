import { guard, reply } from "../../../admin/guard.ts";
import { distanceMeters, parseEdge, parseNode, parseSite, ValidationError } from "../../../admin/entry-validation.ts";
import { AdminError, createEdge, createNode, createSite } from "../../../admin/survey-db.ts";

// New rows are always created unverified; approval stays a separate, explicit step.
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
  try {
    switch (input.entry) {
      case "site": return reply({ row: await createSite(parseSite(input)) });
      case "node": return reply({ row: await createNode(parseNode(input)) });
      case "edge": return reply({ row: await createEdge(parseEdge(input), distanceMeters) });
      default: return reply({ error: "알 수 없는 입력 종류입니다." }, 400);
    }
  } catch (error) {
    if (error instanceof ValidationError) return reply({ error: error.message }, 400);
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    // Name and message only: never request headers or keys.
    console.error("[admin/create]", error instanceof Error ? error.name + ": " + error.message : "unknown error");
    return reply({ error: "저장하지 못했습니다." }, 500);
  }
}
