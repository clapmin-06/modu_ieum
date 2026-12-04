import { guard, reply } from "../../../admin/guard.ts";
import { linkPoints } from "../../../admin/link-points.ts";
import { phase7Graph } from "../../../phase7-graph";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  const query = new URL(request.url).searchParams;
  const latitude = Number(query.get("lat")), longitude = Number(query.get("lng"));
  if (!(latitude > 37.52 && latitude < 37.61 && longitude > 126.89 && longitude < 126.99))
    return reply({ error: "잘못된 좌표입니다." }, 400);
  try {
    return reply(linkPoints((await phase7Graph()).graph, [longitude, latitude]));
  } catch (error) {
    console.error("[admin/link-points]", error instanceof Error ? error.message : "unknown error");
    return reply({ error: "주변 길을 불러오지 못했습니다." }, 500);
  }
}
