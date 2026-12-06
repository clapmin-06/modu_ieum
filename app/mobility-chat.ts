import type { Point } from "./network";
import type { WheelchairType } from "./route-accessibility.ts";
import type { Failure, Options, Route } from "./routing";
import { wheelchairModes, type WheelchairMode } from "./wheelchair.ts";

export type Conditions = {
  origin: string | null; destination: string | null;
  wheelchair: boolean | null; avoidSteps: boolean | null; avoidSteep: boolean | null;
  maxSlope: number | null; maxDistance: number | null;
  companionship: "solo" | "accompanied" | null;
  wheelchairMode?: WheelchairMode|null; allowDetour?:boolean|null;
  walkingAid?:boolean|null; preferElevator?:boolean|null;
  wheelchairType?:WheelchairType|null; maxKerbMeters?:number|null; minWidthMeters?:number|null;
};
export const emptyConditions: Conditions = {
  origin:null,destination:null,wheelchair:null,avoidSteps:null,avoidSteep:null,
  maxSlope:null,maxDistance:null,companionship:null,wheelchairMode:null,allowDetour:null,wheelchairType:null,maxKerbMeters:null,minWidthMeters:null,walkingAid:null,preferElevator:null,
};

export const conditionsSchema = {
  type:"object", additionalProperties:false, required:Object.keys(emptyConditions),
  properties:{
    origin:{type:["string","null"],description:"Explicit starting place or OSM node ID, verbatim."},
    destination:{type:["string","null"],description:"Explicit destination or OSM node ID, verbatim."},
    wheelchair:{type:["boolean","null"]},
    avoidSteps:{type:["boolean","null"]},
    avoidSteep:{type:["boolean","null"],description:"Explicit qualitative desire to avoid steep climbs."},
    maxSlope:{type:["number","null"],description:"Explicit maximum slope as a percentage."},
    maxDistance:{type:["number","null"],description:"Explicit maximum total walking distance in meters."},
    companionship:{type:["string","null"],enum:["solo","accompanied",null]},
    wheelchairMode:{type:["string","null"],enum:[...Object.keys(wheelchairModes),null]},
    allowDetour:{type:["boolean","null"]},
    walkingAid:{type:["boolean","null"]},
    preferElevator:{type:["boolean","null"],description:"Only when the user explicitly wants a route that uses elevators."},
    wheelchairType:{type:["string","null"],enum:["manual","powered",null]},
    maxKerbMeters:{type:["number","null"],description:"Only explicit maximum curb/threshold height converted to meters."},
    minWidthMeters:{type:["number","null"],description:"Only explicit minimum clear width converted to meters."},
  },
};

export function validateConditions(value: unknown): Conditions | null {
  if (!value || typeof value!=="object" || Array.isArray(value)) return null;
  const r = value as Record<string,unknown>;
  if (Object.keys(r).some(key=>!Object.hasOwn(emptyConditions,key))) return null;
  if (r.wheelchairMode!=null&&(typeof r.wheelchairMode!=="string"||!Object.hasOwn(wheelchairModes,r.wheelchairMode))) return null;
  if(r.wheelchairType!=null&&r.wheelchairType!=="manual"&&r.wheelchairType!=="powered")return null;
  for(const name of ["maxKerbMeters","minWidthMeters"]){
    const n=r[name];
    if(n!=null&&(typeof n!=="number"||!Number.isFinite(n)||n<0))return null;
  }
  if (r.allowDetour!=null&&typeof r.allowDetour!=="boolean") return null;
  if (r.walkingAid!=null&&typeof r.walkingAid!=="boolean") return null;
  if (r.preferElevator!=null&&typeof r.preferElevator!=="boolean") return null;
  for (const key of ["origin","destination"]) {
    if (r[key]!==null && (typeof r[key]!=="string" || !r[key].trim() || r[key].length>160)) return null;
  }
  for (const key of ["wheelchair","avoidSteps","avoidSteep"]) {
    if (r[key]!==null && typeof r[key]!=="boolean") return null;
  }
  for (const key of ["maxSlope","maxDistance"]) {
    if (r[key]!==null && (typeof r[key]!=="number" || !Number.isFinite(r[key]) || r[key]<0)) return null;
  }
  if (![null,"solo","accompanied"].includes(r.companionship as null|string)) return null;
  return value as Conditions;
}

const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\s+/g," ").toLowerCase();
function resolve(label: string | null, points: Point[], selected?: Point) {
  if (label===null) return points.find(point=>point.id===selected?.id && point.kind==="node");
  const term = normalize(label);
  const matches = points.filter(p=>normalize(p.id)===term || normalize(p.name)===term);
  return matches.length===1 && matches[0].kind==="node" ? matches[0] : undefined;
}

export function resolveTravelPoints(c: Conditions, points: Point[], selected: {start?:Point; end?:Point}) {
  return {start:resolve(c.origin,points,selected.start),end:resolve(c.destination,points,selected.end)};
}

export function routeInput(c: Conditions, points: Point[], selected: {start?:Point; end?:Point}) {
  const {start,end} = resolveTravelPoints(c,points,selected);
  const questions = [];
  if (!start || !end) {
    const fields = !start&&!end ? "출발지와 목적지" : !start ? "출발지" : "목적지";
    const named = (!start&&c.origin!==null)||(!end&&c.destination!==null);
    questions.push(named
      ? fields+"를 그래프에서 정확히 확인하지 못했어요. OSM 노드 ID를 알려주거나 지도에서 보행 노드를 선택해 주세요."
      : fields+"를 알려주거나 지도에서 보행 노드를 선택해 주세요.");
  }
  if (c.avoidSteep===true && c.maxSlope===null) questions.push("최대 경사를 몇 %로 제한할까요? 수치 제한 없이 계산하려면 그렇게 알려 주세요.");
  if (!start || !end || questions.length) return {ready:false as const,question:questions.join(" ")};
  const options: Options = {
    wheelchair:c.wheelchair??undefined,
    wheelchairMode:c.wheelchair===true?c.wheelchairMode??"balanced":undefined,
    allowSteps:c.avoidSteps===null?undefined:!c.avoidSteps,
    maxSlope:c.maxSlope??undefined,maxDistance:c.maxDistance??undefined,
    maxKerbMeters:c.maxKerbMeters??undefined,minWidthMeters:c.minWidthMeters??undefined,
    wheelchairType:c.wheelchairType??undefined,preferElevator:c.preferElevator===true?true:undefined,personalized:true,
  };
  return {ready:true as const,start,end,options};
}

export function compareTravel(c: Conditions) {
  const {wheelchair,avoidSteps,avoidSteep,maxSlope,maxDistance,wheelchairType,maxKerbMeters,minWidthMeters} = c;
  const restrictions = {wheelchair,avoidSteps,avoidSteep,maxSlope,maxDistance,wheelchairType,maxKerbMeters,minWidthMeters};
  return {solo:{...restrictions},accompanied:{...restrictions}};
}

export function explainRoute(route: Route) {
  const {distance,seconds,speed,level,constraints,verification} = route;
  const basis = level==="candidate"
    ? "접근성 미확인 후보 중 거리 기준으로 계산했어요."
    : "지도 기록상 요청 조건을 충족하는 경로 중 거리 기준으로 계산했어요.";
  return basis+" "+distance.toFixed(1)+"m, 약 "+(seconds/60).toFixed(1)+"분("+speed+"m/s 가정)이에요. "
    +"계단 "+constraints.steps+"개, 휠체어 통행 미확인 "+constraints.unknownWheelchair+"개, 경사 미확인 "
    +constraints.unknownSlope+"개, 통행 조건 검토 필요 "+constraints.accessReview+"개 구간이에요. "
    +"검증 "+verification.verified+"개, 미검증 "+verification.unverified+"개 구간이며, 시간은 추정치입니다."
    +(route.uncertainty?" 휠체어 미확인 거리 "+route.uncertainty.unknownDistance.toFixed(1)+"m. 불확실성 점수 "+route.uncertainty.score.toFixed(2)+"는 통행 성공 확률이 아닙니다.":"");
}

export const routeFailures: Record<Failure,string> = {
  endpoint:"보행 그래프에 연결된 출발지·목적지를 선택해 주세요.",
  same:"출발지와 목적지가 같은 노드예요.",
  invalid:"경사와 거리 제한은 0 이상이어야 해요.",
  isolated:"선택한 보행 노드에 연결 구간이 없어요.",
  disconnected:"두 지점은 보행 그래프에서 연결되어 있지 않아요.",
  direction:"보행 방향 제한을 적용하면 갈 수 없어요.",
  access:"통행 제한 또는 검증 반려 구간을 제외하면 경로가 없어요.",
  steps:"계단을 제외하면 경로가 없어요.",
  wheelchair:"휠체어 통행 불가 구간을 제외하면 경로가 없어요.",
  unverified:"접근성이 확인된 구간만으로는 경로를 찾을 수 없어요. 다른 모드에서는 미확인 후보를 검토할 수 있어요.",
  slope:"최대 경사 조건을 적용하면 경로가 없어요.",
  dimensions:"단차·통과 폭 또는 승강기 운행 제약을 적용하면 경로가 없어요.",
  distance:"최대 이동 거리 안에 경로가 없어요.",
};
