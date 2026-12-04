// Outdoor points an entrance can be linked to, judged on the same walking graph the route search uses.
import { externalDistance } from "../external-validation.ts";
import type { Edge, Point, Position } from "../network.ts";

export type LinkPoint = { id: string; position: Position; meters: number; connected: boolean };
export type LinkLine = { positions: [Position, Position]; steps: boolean; connected: boolean };

// Same ground-level filter the outdoor route search applies.
const outdoor = (edge: Edge) => (!edge.tags.indoor || edge.tags.indoor === "no") && edge.highway !== "corridor" && edge.highway !== "elevator";

/** Ids in the largest connected piece of the graph. Points outside it are dead islands: no trip can leave them. */
function mainComponent(edges: Edge[]) {
  const next = new Map<string, string[]>();
  for (const { from, to } of edges)
    for (const [a, b] of [[from, to], [to, from]]) {
      const list = next.get(a);
      if (list) list.push(b); else next.set(a, [b]);
    }
  const seen = new Set<string>();
  let best = new Set<string>();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const members = new Set([start]), queue = [start];
    seen.add(start);
    while (queue.length) for (const id of next.get(queue.pop()!)!) if (!seen.has(id)) { seen.add(id); members.add(id); queue.push(id); }
    if (members.size > best.size) best = members;
  }
  return best;
}

export function linkPoints(graph: { points: Point[]; edges: Edge[] }, position: Position, radius = 60) {
  const edges = graph.edges.filter(outdoor);
  const main = mainComponent(edges);
  const used = new Set(edges.flatMap(edge => [edge.from, edge.to]));
  const byId = new Map(graph.points.map(point => [point.id, point]));
  const points: LinkPoint[] = graph.points
    .filter(point => used.has(point.id) && /^\d+$/.test(point.id))
    .map(point => ({ id: point.id, position: point.position, meters: externalDistance(position, point.position), connected: main.has(point.id) }))
    .filter(point => point.meters <= radius)
    // Usable points first, nearest first.
    .sort((a, b) => Number(b.connected) - Number(a.connected) || a.meters - b.meters);
  const lines: LinkLine[] = edges.flatMap(edge => {
    const a = byId.get(edge.from)?.position, b = byId.get(edge.to)?.position;
    if (!a || !b || Math.min(externalDistance(position, a), externalDistance(position, b)) > radius + 30) return [];
    return [{ positions: [a, b] as [Position, Position], steps: edge.highway === "steps", connected: main.has(edge.from) }];
  });
  return { points, lines };
}
