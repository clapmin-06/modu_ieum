import { guard, reply } from "../../../../admin/guard.ts";
import { AdminError, setPhotoPublished } from "../../../../admin/survey-db.ts";

export async function POST(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  const input = await request.json().catch(() => null) as { id?: unknown; published?: unknown } | null;
  const id = Number(input?.id);
  if (!Number.isSafeInteger(id) || id <= 0 || typeof input?.published !== "boolean") return reply({ error: "잘못된 요청입니다." }, 400);
  try {
    await setPhotoPublished(id, input.published);
    return reply({ ok: true });
  } catch (error) {
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    return reply({ error: "처리하지 못했습니다." }, 500);
  }
}
