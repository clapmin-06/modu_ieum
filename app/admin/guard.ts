import { adminAllowed, reviewerName, sameOriginRequest } from "./gate.ts";

export const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Shared checks for admin API routes. Returns the reviewer name, or a ready-made error Response. */
export function guard(request: Request): { reviewer: string } | Response {
  if (!adminAllowed(request.headers.get("host"))) return new Response(null, { status: 404 });
  if (!sameOriginRequest(request.headers)) return reply({ error: "허용되지 않은 요청 출처입니다." }, 403);
  const reviewer = reviewerName();
  if (!reviewer) return reply({ error: "MODUIEUM_ADMIN_NAME을 .env.local에 설정해 주세요." }, 503);
  return { reviewer };
}
