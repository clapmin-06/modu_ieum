// What a visitor needs to follow the surveyed part of a route: where it is, in order, with notes and photos.
import type { Position } from "./network.ts";
import type { SurveyData } from "./survey-network.ts";

export type SurveyStep = { id: string; position: Position; title: string; details: string[]; photos: string[] };
export type SurveyGuide = { sections: { geometry: Position[]; verified: boolean }[]; steps: SurveyStep[] };

const kinds: Record<string, string> = { corridor: "복도", door: "문", elevator: "승강기", ramp: "경사로", steps: "계단", connector: "바깥 길" };
const floor = (level: string | null | undefined) =>
  !level ? "" : /^-\d+$/.test(level) ? "지하 " + level.slice(1) + "층" : level + "층";

export function surveyGuide(segmentIds: string[], positions: Position[], survey: SurveyData): SurveyGuide | undefined {
  const nodes = new Map(survey.nodes.map(node => [node.node_id, node]));
  const edges = new Map(survey.edges.map(edge => [edge.edge_id, edge]));
  const shown = new Set<string>();
  // Each photo is listed once, at the first step that passes it.
  const photos = (key: "node_id" | "edge_id", id: number) => (survey.photos ?? [])
    .filter(photo => photo[key] === id && !shown.has(photo.url)).map(photo => { shown.add(photo.url); return photo.url; });
  const guide: SurveyGuide = { sections: [], steps: [] };
  segmentIds.forEach((segmentId, index) => {
    const match = /^survey-(edge|link)-(\d+)/.exec(segmentId);
    if (!match) return;
    const geometry = positions.slice(index, index + 2);
    guide.sections.push({ geometry, verified: match[1] === "edge" });
    const edge = match[1] === "edge" ? edges.get(Number(match[2])) : undefined;
    if (!edge) return;
    let from = nodes.get(edge.from_node_id), to = nodes.get(edge.to_node_id);
    if (!from || !to) return;
    // Walk the edge in the direction of travel.
    const near = (node: typeof from) => Math.hypot(node!.longitude - geometry[0][0], node!.latitude - geometry[0][1]);
    const levelChange = from.level !== to.level;
    const reversed = near(to) < near(from) || (levelChange && near(to) === near(from) && guide.steps.at(-1)?.id.endsWith(":" + to.node_id));
    if (reversed) [from, to] = [to, from];
    const name = (node: NonNullable<typeof from>) => node.name?.trim() || floor(node.level) || "지점 " + node.node_id;
    const title = edge.kind === "elevator"
      ? "승강기 " + [floor(from.level), floor(to.level)].filter(Boolean).join(" → ")
      : (kinds[edge.kind] ?? "구간") + ": " + name(from) + " → " + name(to);
    const details = [
      ...(edge.kind === "elevator" ? [] : ["약 " + Math.round(edge.distance_m) + "m"]),
      "휠체어 " + (edge.wheelchair_passable === true ? "통행 가능" : edge.wheelchair_passable === false ? "통행 불가" : "통행 여부 미확인"),
      ...[edge.note, ...[from, to].map(node => node.note && name(node) + " – " + node.note)].filter((text): text is string => !!text),
      ...(edge.observed_at ? ["조사일 " + edge.observed_at.slice(0, 10)] : []),
    ];
    guide.steps.push({ id: "step-" + edge.edge_id + ":" + to.node_id, position: geometry[0], title, details,
      photos: [...photos("node_id", from.node_id), ...photos("edge_id", edge.edge_id), ...photos("node_id", to.node_id)] });
  });
  return guide.sections.length ? guide : undefined;
}
