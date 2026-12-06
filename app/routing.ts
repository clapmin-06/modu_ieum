import type { Edge, Network, Position } from "./network";
import { checkPassage, factsFromEdge, type PassageLimits, type WheelchairType } from "./route-accessibility.ts";
import { assessWheelchair, uncertaintySummary, wheelchairCost, wheelchairModes, type AccessEvidence, type WheelchairMode } from "./wheelchair.ts";

export type Options = PassageLimits & { allowSteps?: boolean; maxDistance?: number; wheelchairMode?: WheelchairMode;
  wheelchairType?:WheelchairType; personalized?:boolean;
  /** Soft preference: elevator hops are nearly free and stairs are costly, but nothing is excluded. */
  preferElevator?:boolean };
export type Failure = "endpoint" | "same" | "invalid" | "isolated" | "disconnected" | "direction" | "access" | "steps" | "wheelchair" | "unverified" | "slope" | "dimensions" | "distance";
type Arc = { from: string; to: string; edge: Edge; slope: number | null; evidence?: AccessEvidence; passage?:ReturnType<typeof checkPassage> };
type Path = { arcs: Arc[]; distance: number };
export type Route = ReturnType<typeof summarize>;
type Result = { primary: Route; alternative?: Route; reason?: never } | { reason: Failure; primary?: never; alternative?: never };

function grade(value: Edge["slope"]) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.abs(value) : null;
  const match = value?.match(/^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(%|°)$/);
  if (!match) return null;
  const number = Math.abs(Number(match[1]));
  if (!Number.isFinite(number) || (match[2] === "°" && number >= 90)) return null;
  return match[2] === "°" ? Math.tan(number * Math.PI / 180) * 100 : number;
}

function direction(edge: Edge) {
  const footOnly = ["steps", "footway", "pedestrian", "path"].includes(edge.highway);
  if (edge.tags["oneway:foot:conditional"] || (footOnly && edge.tags["oneway:conditional"])) return "closed";
  const tag = edge.tags["oneway:foot"] ?? (footOnly ? edge.tags.oneway : undefined);
  if (tag === undefined || ["no", "false", "0"].includes(tag)) return "both";
  if (["yes", "true", "1"].includes(tag)) return "forward";
  return tag === "-1" ? "backward" : "closed";
}

function adjacency(arcs: Arc[]) {
  const result = new Map<string, Arc[]>();
  for (const arc of arcs) {
    const list = result.get(arc.from);
    if (list) list.push(arc); else result.set(arc.from, [arc]);
  }
  return result;
}

type Item = {node:string; distance:number; length:number; previous?:Item; arc?:Arc; priority?:number};
const order = (item: Item) => item.priority ?? item.distance;
class Queue {
  private heap: Item[] = [];
  push(item: Item) {
    let i = this.heap.length;
    this.heap.push(item);
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2);
      if (order(this.heap[parent]) <= order(item)) break;
      this.heap[i] = this.heap[parent];
      i = parent;
    }
    this.heap[i] = item;
  }
  pop() {
    const first = this.heap[0], last = this.heap.pop();
    if (!last || this.heap.length === 0) return first;
    let i = 0;
    for (let child = 2 * i + 1; child < this.heap.length; child = 2 * i + 1) {
      if (child + 1 < this.heap.length && order(this.heap[child + 1]) < order(this.heap[child])) child++;
      if (order(this.heap[child]) >= order(last)) break;
      this.heap[i] = this.heap[child];
      i = child;
    }
    this.heap[i] = last;
    return first;
  }
}

export type ArcCost = (arc: Readonly<Arc>) => number;

const elevatorArc = (arc: Readonly<Arc>) => arc.edge.highway === "elevator";
// Elevator hops are short, so the nudge must come from penalising the alternatives.
function withElevatorPreference(options: Options, cost?: ArcCost): ArcCost | undefined {
  if (!options.preferElevator) return cost;
  return arc => {
    const base = cost ? cost(arc) : arc.edge.distance;
    if (elevatorArc(arc)) return base * 0.1;
    return arc.edge.highway === "steps" ? base * 6 + 30 : base;
  };
}

function search(graph:Map<string,Arc[]>, start:string|readonly string[], limit:number,
  end?:string|ReadonlySet<string>, banned?:Arc, cost?:ArcCost, heuristic?:(node:string)=>number) {
  const queue=new Queue();
  const labels=new Map<string,Item[]>();
  const distances=new Map<string,number>();
  for (const node of typeof start==="string"?[start]:start) {
    const initial:Item={node,distance:0,length:0,priority:heuristic?.(node)};
    labels.set(node,[initial]);
    distances.set(node,0);
    queue.push(initial);
  }
  const constrained=cost!==undefined&&Number.isFinite(limit);
  const dominates=(a:Item,b:Item)=>a.distance<=b.distance&&(!constrained||a.length<=b.length);
  for(let item=queue.pop();item;item=queue.pop()){
    if(!labels.get(item.node)?.includes(item))continue;
    const isEnd=typeof end==="string"?item.node===end:end?.has(item.node);
    if(isEnd)return {distances,winner:item};
    for(const arc of graph.get(item.node)??[]){
      if(banned&&arc.from===banned.from&&arc.to===banned.to)continue;
      const length=item.length+arc.edge.distance, increment=cost?cost(arc):arc.edge.distance;
      const next:Item={node:arc.to,length,distance:item.distance+increment,previous:item,arc};
      if(length>limit||!Number.isFinite(next.distance)||increment<0)continue;
      if(heuristic)next.priority=next.distance+heuristic(next.node);
      const existing=labels.get(arc.to)??[];
      if(existing.some(old=>dominates(old,next)))continue;
      labels.set(arc.to,[...existing.filter(old=>!dominates(next,old)),next]);
      distances.set(arc.to,length);
      queue.push(next);
    }
  }
  return {distances,winner:undefined};
}

function shortest(graph:Map<string,Arc[]>,start:string,end:string,limit=Infinity,banned?:Arc,
  cost?:(arc:Arc)=>number):Path|undefined {
  const {winner}=search(graph,start,limit,end,banned,cost);
  return pathFrom(winner);
}

function pathFrom(winner:Item|undefined):Path|undefined {
  if(!winner?.arc)return;
  const arcs:Arc[]=[];
  for(let item:Item|undefined=winner;item?.arc;item=item.previous)arcs.push(item.arc);
  return {arcs:arcs.reverse(),distance:winner.length};
}

function alternate(graph: Map<string, Arc[]>, path: Path, start: string, end: string, limit: number) {
  let best: Path | undefined;
  // A different node sequence must omit at least one directed hop of a shortest simple path.
  for (const arc of path.arcs) {
    const option = shortest(graph, start, end, Math.min(limit, best?.distance ?? Infinity), arc);
    if (option && (!best || option.distance < best.distance)) best = option;
  }
  return best;
}

const accessUnknown = (arc: Arc) => ["service_review","conditional_review","permissive"].includes(arc.edge.access);
const unknownRequested = (arc: Arc, options: Options) => {
  if(arc.passage?.unresolved.some(key=>key!=="access"||options.wheelchair))return true;
  return arc.evidence?arc.evidence.state==="unknown":
    accessUnknown(arc)||(options.wheelchair&&arc.edge.wheelchair===null)||(options.maxSlope!==undefined&&arc.slope===null);
};

function summarize(path: Path, positions: Map<string, Position>, options: Options) {
  const speed = options.wheelchair ? 0.8 : 1.2;
  const {arcs, distance} = path;
  const nodes = [arcs[0].from, ...arcs.map(arc => arc.to)];
  const verified = arcs.filter(arc => arc.edge.status === "verified").length;
  const knownSlopes = arcs.flatMap(arc => arc.slope === null ? [] : [arc.slope]);
  const uncertainty=options.wheelchairMode&&options.wheelchair
    ? uncertaintySummary(arcs.map(arc=>({distance:arc.edge.distance,evidence:arc.evidence!}))) : undefined;
  return {
    uncertainty,
    nodes, positions: nodes.map(node => positions.get(node)!), distance, speed,
    seconds: Math.ceil(distance / speed),
    level: arcs.some(arc => unknownRequested(arc,options)) ? "candidate" as const : "matched" as const,
    constraints: {
      steps: arcs.filter(arc => arc.edge.highway === "steps").length,
      unknownWheelchair: arcs.filter(arc => arc.edge.wheelchair === null).length,
      unknownSlope: arcs.length - knownSlopes.length,
      maxKnownSlope: knownSlopes.length ? Math.max(...knownSlopes) : null,
      accessReview: arcs.filter(accessUnknown).length,
    },
    verification: {verified, unverified: arcs.length - verified},
    segments: arcs.map(({from,to,edge,slope,evidence,passage}) => ({
      id:edge.id, from, to, distance:edge.distance, type:edge.highway, wheelchair:edge.wheelchair,
      slope, evidence, passage, access:edge.access, status:edge.status ?? "unverified", source:edge.source,
    })),
  };
}

type Graph = Pick<Network,"points"|"edges">;

function buildGraph(network: Graph, options: Options, positions: Map<string, Position>) {
  const undirected: Arc[] = [], directed: Arc[] = [];
  const nodeTags=new Map(network.points.filter(p=>p.tags).map(p=>[p.id,p.tags!]));
  for (const edge of network.edges) {
    if (!positions.has(edge.from) || !positions.has(edge.to) || !Number.isFinite(edge.distance) || edge.distance <= 0) continue;
    const tags=[nodeTags.get(edge.from)??{},nodeTags.get(edge.to)??{}];
    const customized=options.personalized||options.minWidthMeters!==undefined||options.maxKerbMeters!==undefined;
    const slope = grade(edge.slope??(customized||options.wheelchair&&options.wheelchairMode?edge.tags.incline??null:null));
    const passage=customized?checkPassage(factsFromEdge(edge,tags),{...options,avoidSteps:options.allowSteps===false}):undefined;
    const old=options.wheelchair&&options.wheelchairMode?
      assessWheelchair(edge,tags,options.maxSlope!==undefined,!customized):undefined;
    const evidence=old?.state==="verified_accessible"&&passage?.unresolved.length?
      {...old,state:"unknown" as const,score:Math.max(.65,old.score??0)}:old;
    const forward = {from:edge.from,to:edge.to,edge,slope,evidence,passage};
    const backward = {...forward,from:edge.to,to:edge.from};
    undirected.push(forward,backward);
    const rule = direction(edge);
    if (rule === "both" || rule === "forward") directed.push(forward);
    if (rule === "both" || rule === "backward") directed.push(backward);
  }
  // Filter restrictions before optimizing; rejected and unresolved conditional access are excluded.
  const allowed = directed.filter(({edge,passage}) => edge.status !== "rejected" &&
    !["prohibited","restricted","conditional_review"].includes(edge.access)&&!passage?.failed.includes("access"));
  const stairs = options.allowSteps === false || options.wheelchair
    ? allowed.filter(({edge,passage})=>edge.highway!=="steps"&&!passage?.failed.includes("steps")) : allowed;
  const wheelchair = options.wheelchair ? stairs.filter(({edge,evidence,passage})=>edge.wheelchair!==false&&evidence?.state!=="verified_inaccessible"&&
      !passage?.failed.includes("wheelchair")) : stairs;
  const slopes = options.maxSlope !== undefined
    ? wheelchair.filter(arc=>arc.slope===null || arc.slope<=options.maxSlope!) : wheelchair;
  const dimensions=slopes.filter(({passage})=>!passage?.failed.some(k=>k==="kerb"||k==="width"||k==="elevatorOperation"));
  const eligible = adjacency(dimensions);
  const strict = adjacency(dimensions.filter(arc=>!unknownRequested(arc,options)));
  return {undirected,directed,allowed,stairs,wheelchair,slopes,dimensions,eligible,strict};
}

// Offline candidate entry point. Existing app callers continue to use planRoute.
export function prepareRouting(network: Graph, options: Options = {}) {
  const positions = new Map(network.points.filter(p=>p.kind==="node").map(p=>[p.id,p.position]));
  const {eligible,strict} = buildGraph(network,options,positions);
  const graph = options.wheelchairMode==="verified"?strict:eligible;
  const euclidean = (a:Position,b:Position) => Math.hypot(a[0]-b[0],a[1]-b[1]);
  let scale = Infinity;
  for (const arcs of graph.values()) {
    for (const {from,to,edge} of arcs) {
      const separation = euclidean(positions.get(from)!,positions.get(to)!);
      if (separation>0)scale=Math.min(scale,edge.distance/separation);
    }
  }
  if (!Number.isFinite(scale)) scale=0;

  function route(starts:string[], ends:string[], limit=Infinity, baseCost?:ArcCost, useAStar=false) {
    const cost=withElevatorPreference(options,baseCost);
    const origins = [...new Set(starts)].filter(id=>positions.has(id));
    const targets = new Set(ends.filter(id=>positions.has(id)&&!origins.includes(id)));
    if (!origins.length||!targets.size) return;
    let costPerMeter=1;
    if (useAStar&&cost) {
      for (const arcs of graph.values()) {
        for (const arc of arcs) {
          const weight=cost(arc);
          if (Number.isFinite(weight)&&weight>=0)
            costPerMeter=Math.min(costPerMeter,weight/arc.edge.distance);
        }
      }
    }
    const destinations=[...targets].map(id=>positions.get(id)!);
    const heuristic = useAStar ? (id:string) => Math.min(...destinations.map(target=>
      costPerMeter*scale*euclidean(positions.get(id)!,target))) : undefined;
    const path = pathFrom(search(graph,origins,Math.min(limit,options.maxDistance??Infinity),
      targets,undefined,cost,heuristic).winner);
    if (path) return summarize(path,positions,options);
  }

  function partial(starts:string[], target:Position, towardStart=false) {
    const reversed = towardStart && adjacency([...graph.values()].flat().map(arc=>({...arc,from:arc.to,to:arc.from})));
    const map = reversed || graph;
    const origins = starts.filter(id=>positions.has(id));
    if (!origins.length) return;
    const {distances} = search(map,origins,options.maxDistance??Infinity);
    let closest:string|undefined, separation=Infinity;
    for (const id of distances.keys()) {
      const d=euclidean(positions.get(id)!,target);
      if (d<separation) {closest=id;separation=d;}
    }
    if (!closest || origins.includes(closest)) return;
    const path=pathFrom(search(map,origins,options.maxDistance??Infinity,closest).winner);
    if (!path) return;
    if (towardStart) path.arcs=path.arcs.reverse().map(arc=>({...arc,from:arc.to,to:arc.from}));
    return summarize(path,positions,options);
  }

  function candidates(start:string,end:string,firstOnly=false) {
    if (!positions.has(start)||!positions.has(end)||start===end) return [];
    const limit=options.maxDistance??Infinity;
    const mode=options.wheelchairMode??"balanced";
    const cost:ArcCost|undefined=withElevatorPreference(options,options.wheelchair&&mode!=="verified"
      ? arc=>wheelchairCost(arc.edge.distance,arc.evidence!,mode):undefined);
    const first=shortest(graph,start,end,limit,undefined,cost);
    if(!first)return [];
    if(firstOnly)return [summarize(first,positions,options)];
    const distanceRoute=shortest(graph,start,end,limit);
    const found=new Map<string,Path>();
    const key=(path:Path)=>path.arcs.map(a=>a.edge.id).join("|");
    const remember=(option:Path|undefined)=>{
      if(option&&!found.has(key(option)))found.set(key(option),option);
    };
    remember(first);
    remember(distanceRoute);
    // Fixed sample of directed hops, spread by distance. The search reuses the admitted graph.
    const samples=new Set<number>();
    for(let i=0;i<12;i++) samples.add(Math.round((first.arcs.length-1)*i/11));
    for(const index of samples) remember(shortest(graph,start,end,limit,first.arcs[index],cost));
    return [...found.values()].map(path=>summarize(path,positions,options));
  }

  return {route,partial,candidates};
}

export function planRoute(network: Pick<Network,"points"|"edges">, start: string, end: string, options: Options = {}): Result {
  const positions = new Map(network.points.filter(p=>p.kind==="node").map(p=>[p.id,p.position]));
  if (!positions.has(start) || !positions.has(end)) return {reason:"endpoint"};
  if (start === end) return {reason:"same"};
  if ([options.maxSlope,options.maxDistance,options.minWidthMeters,options.maxKerbMeters].some(x=>x !== undefined && (!Number.isFinite(x)||x<0))) return {reason:"invalid"};
  const {undirected,directed,allowed,stairs,wheelchair,slopes,dimensions,eligible,strict} = buildGraph(network,options,positions);
  const limit = options.maxDistance ?? Infinity;
  const mode=options.wheelchair?options.wheelchairMode:undefined;
  const cost=withElevatorPreference(options,mode?arc=>wheelchairCost(arc.edge.distance,arc.evidence!,mode):undefined);
  const known = !mode||mode==="verified"?shortest(strict,start,end,limit,undefined,cost):undefined;
  const primary = mode==="verified"?known : known??shortest(eligible,start,end,limit,undefined,cost);
  if(mode==="verified"&&!primary&&shortest(eligible,start,end,limit))return {reason:"unverified"};
  if (primary) {
    const other = mode ? undefined : (known && alternate(strict,primary,start,end,limit)) ?? alternate(eligible,primary,start,end,limit);
    return {primary:summarize(primary,positions,options), alternative:other && summarize(other,positions,options)};
  }
  const topo = adjacency(undirected);
  if (!topo.has(start) || !topo.has(end)) return {reason:"isolated"};
  if (!shortest(topo,start,end)) return {reason:"disconnected"};
  for (const [arcs,reason] of [[directed,"direction"],[allowed,"access"],[stairs,"steps"],
    [wheelchair,"wheelchair"],[slopes,"slope"],[dimensions,"dimensions"]] as const) {
    if (!shortest(adjacency(arcs),start,end)) return {reason};
  }
  return {reason:"distance"};
}

export function diagnoseRouting(network:Graph, starts:string[], ends:string[], options:Options) {
  const positions=new Map(network.points.filter(p=>p.kind==="node").map(p=>[p.id,p.position]));
  const graph=buildGraph(network,options,positions);
  const stages=[
    ["topology",graph.undirected],["direction",graph.directed],["access",graph.allowed],
    ["steps",graph.stairs],["wheelchair",graph.wheelchair],["slope",graph.slopes],["dimensions",graph.dimensions],
  ] as const;
  const reports=stages.map(([stage,arcs],i)=>{
    const reached=search(adjacency(arcs),starts,Infinity).distances;
    const allowed=new Set(arcs.map(a=>a.edge.id));
    const removed=i?[...new Set(stages[i-1][1].filter(a=>reached.has(a.from)&&!allowed.has(a.edge.id)).map(a=>a.edge.id))]:[];
    return {stage,visitedNodes:reached.size,reachableDestinations:ends.filter(id=>reached.has(id)),
      directedArcs:arcs.length,excludedFrontierEdges:removed.length,exampleExcludedEdgeIds:removed.slice(0,12)};
  });
  const topology=adjacency(graph.undirected);
  function component(id:string){
    const members=[...search(topology,[id],Infinity).distances.keys()].sort();
    return {id,componentAnchor:members[0]??null,componentSize:members.length};
  }
  return {starts:starts.map(component),ends:ends.map(component),stages:reports,
    firstUnreachableStage:reports.find(report=>!report.reachableDestinations.length)?.stage??null};
}

export function compareWheelchairRoutes(network:Graph,start:string,end:string, options:Options={}) {
  const modes=Object.keys(wheelchairModes) as WheelchairMode[];
  const results=Object.fromEntries(modes.map(mode=>[mode,planRoute(network,start,end,{...options,wheelchair:true,wheelchairMode:mode})])) as Record<WheelchairMode,Result>;
  const groups=new Map<string,{route:Route;modes:WheelchairMode[]}>();
  for(const mode of modes){
    const route=results[mode].primary;
    if(!route)continue;
    const key=JSON.stringify(route.segments.map(segment=>[segment.id,segment.from,segment.to]));
    const group=groups.get(key);
    if(group)group.modes.push(mode);else groups.set(key,{route,modes:[mode]});
  }
  return {results,groups:[...groups.values()]};
}
