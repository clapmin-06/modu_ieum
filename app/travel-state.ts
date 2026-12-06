import { emptyConditions, validateConditions, type Conditions } from "./mobility-chat.ts";
import type { Route } from "./routing";

type Profile = "solo" | "accompanied";
type Slot = "start" | "end";
type Constraints = Omit<Conditions,"origin"|"destination"|"companionship">;
type Travel = {
  points: Partial<Record<Slot,string>>;
  profiles: Partial<Record<Profile,Constraints>>;
  profile:Profile;
  conditions:Conditions;
};

function constraints({wheelchair,avoidSteps,avoidSteep,maxSlope,maxDistance,wheelchairMode,allowDetour,wheelchairType,maxKerbMeters,minWidthMeters,walkingAid,preferElevator}:Conditions):Constraints {
  return {wheelchair,avoidSteps,avoidSteep,maxSlope,maxDistance,wheelchairMode,allowDetour,wheelchairType,maxKerbMeters,minWidthMeters,walkingAid,preferElevator};
}
export function createTravel():Travel {
  return {points:{},profiles:{},profile:"solo",conditions:{...emptyConditions}};
}
export function sessionPreferences(state:Travel) {
  return {profile:state.profile,conditions:constraints(state.conditions),profiles:state.profiles};
}
export function recoverSessionPreferences(raw:string|null):Travel {
  const initial=createTravel();
  try{
    const value=JSON.parse(raw??"null");
    if(!value||!["solo","accompanied"].includes(value.profile))return initial;
    const read=(input:unknown)=>validateConditions({...emptyConditions,
      ...(input&&typeof input==="object"?input:{}),origin:null,destination:null,companionship:null});
    const active=read(value.conditions);
    if(!active)return initial;
    for(const profile of ["solo","accompanied"] as const){
      const saved=value.profiles?.[profile]&&read(value.profiles[profile]);
      if(saved)initial.profiles[profile]=constraints(saved);
    }
    return {...initial,profile:value.profile,conditions:{...constraints(active),origin:null,destination:null,companionship:value.profile}};
  }catch{return initial;}
}
export function changePoint(state:Travel,slot:Slot,id?:string):Travel {
  const field=slot==="start"?"origin":"destination";
  return {...state,points:{...state.points,[slot]:id},conditions:{...state.conditions,[field]:null}};
}
export function profileConditions(state:Travel,profile:Profile):Conditions {
  return {...state.conditions,...state.profiles[profile],companionship:profile};
}
export function updateConditions(state:Travel,patch:Partial<Conditions>):Travel {
  const conditions={...state.conditions,...patch};
  return {...state,conditions,profiles:{...state.profiles,[state.profile]:constraints(conditions)}};
}
export function switchProfile(state:Travel,profile:Profile):Travel {
  return updateConditions({...state,profile,profiles:{...state.profiles,[state.profile]:constraints(state.conditions)}},profileConditions(state,profile));
}

export function applyExtracted(state:Travel,previous:Conditions,next:Conditions):Travel {
  // Ignore echoed fields, since the map or manual options may have changed during the request.
  const patch=Object.fromEntries(Object.entries(next).filter(([key,value])=>previous[key as keyof Conditions]!==value)) as Partial<Conditions>;
  const active=patch.companionship && patch.companionship!==state.profile ? switchProfile(state,patch.companionship) : state;
  return updateConditions(active,patch);
}
export function routeSources(segments:readonly Pick<Route["segments"][number],"source"|"status">[]) {
  const sources=new Map<string,{source:string;verified:number;unverified:number}>();
  for (const {source,status} of segments) {
    const record=sources.get(source)??{source,verified:0,unverified:0};
    if (status==="verified") record.verified++; else record.unverified++;
    sources.set(source,record);
  }
  return [...sources.values()];
}
