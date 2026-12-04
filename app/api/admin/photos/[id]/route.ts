import { guard, reply } from "../../../../admin/guard.ts";
import { AdminError, signedPhotoUrl } from "../../../../admin/survey-db.ts";

// The admin page points its images here, so a link is signed only when the picture is actually requested
// and a page left open never holds expired links.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return reply({ error: "잘못된 요청입니다." }, 400);
  try {
    return new Response(null, { status: 302, headers: { Location: await signedPhotoUrl(id), "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AdminError) return reply({ error: error.message }, error.status);
    return reply({ error: "사진을 불러오지 못했습니다." }, 500);
  }
}
