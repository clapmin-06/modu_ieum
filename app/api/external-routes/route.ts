import { surveyGuide } from "../../survey-guide.ts";
import { approvedSurvey, closedSurveyPlaces, mergeSurvey, type SurveyData } from "../../survey-network.ts";
import { parseExternalSearch } from "../../external-input";
import { readBoundedJson, RequestBodyTooLarge } from "../../request-body";
import { requestExternal } from "../../external-providers";
import type { DisplayLastMeter, DisplayRoute, ExternalSearchResponse, RouteFailureCode } from "../../external-route-types";
import { selectExternalRoutes, validateExternalRoute } from "../../external-validation";
import { phase7Graph } from "../../phase7-graph";
import { diagnoseRouting, planRoute, prepareRouting } from "../../routing";
import { documentedConnection, entranceOpening } from "../../entrance-evidence";
import { isDaewooMainBuilding, phase8Endpoint } from "../../phase8-endpoints";
import { assessExternalContext, assessLocalContext, externalObservations } from "../../accessibility-evidence";
import { evaluateWheelchairSegment } from "../../wheelchair-segment-risk";
import { evaluateArchivedEvidence, phase12Evidence } from "../../phase12-evidence";
import { assessRouteEvidence, type CheckName } from "../../route-accessibility";
import { wheelchairModes } from "../../wheelchair";
import type { Position } from "../../network";
import { cachedStationPublicData, hasActiveExitClosure } from "../../station-public-data";
import { rankWheelchairRoutes, type CriticalGap } from "../../wheelchair-ranking";
import {allowsExperimentalConnector,endpointType,experimentalConnectorLimit,indexedOutdoorEdges,movementStatus,outdoorCandidates,outdoorLastMeter,splitProjectedEdges} from "../../outdoor-routing";
import type {RouteEndpoint} from "../../external-route-types";
import { recordedLandmarkRoutes } from "../../recorded-wheelchair-routes";
import type { ExternalRoute } from "../../external-providers";

export const runtime="nodejs";
const headers={"Cache-Control":"no-store"};
const respond=(body:ExternalSearchResponse,status=200)=>Response.json(body,{headers,status});
const phase6Policy={alpha:1,beta:0,gamma:0,delta:null};
const snapshot="2026-11-29T13:30:21Z";
type Ranked={display:DisplayRoute;cost:number};
const full=(candidate:DisplayRoute)=>candidate.originConnected&&candidate.destinationConnected;

function alternatives(items:Ranked[],preferElevator=false){
  const unique=[...new Map(items.map(item=>[item.display.id,item])).values()];
  const lift=(item:Ranked)=>preferElevator&&item.display.usesElevator?1:0;
  const byCost=[...unique].sort((a,b)=>Number(full(b.display))-Number(full(a.display))||lift(b)-lift(a)||a.cost-b.cost||
    a.display.distance-b.display.distance);
  const byDistance=[...unique].sort((a,b)=>a.display.distance-b.display.distance);
  const byEvidence=[...unique].sort((a,b)=>(a.display.evidenceScore??1)-(b.display.evidenceScore??1)||
    a.display.distance-b.display.distance);
  const first=byCost[0];
  if(!first)return [];
  const other=byDistance.find(x=>x!==first);
  const informative=byEvidence.find(x=>x!==first&&x!==other&&
    (x.display.evidenceScore??1)<(first.display.evidenceScore??1));
  return [
    {...first.display,role:first.display.routeAssessment?.classification==="C"?"접근 구간 후보":"추천 후보",recommendationReason:full(first.display)?
      "양 끝점에 OSM 보행 연결 근거가 있고, 같은 연결 수준에서 이동 조건과 구간별 정보 비용을 비교했습니다.":
      "확보한 후보 중 이동 거리와 구간별 정보 비용을 비교했습니다. 마지막 접속은 따로 확인해야 합니다."},
    ...(other?[{...other.display,role:"거리 대안",recommendationReason:"추천 후보와 겹치지 않는 경로 중 이동 거리가 가장 짧습니다."}]:[]),
    ...(informative?[{...informative.display,role:"정보 미확인 최소 대안",recommendationReason:"추천 후보보다 적용 가능한 접근성 항목의 정보가 더 많이 기록돼 있습니다."}]:[]),
  ];
}
function displayLastMeter(value:DisplayLastMeter):DisplayLastMeter {
  const {status,representativePoint,entrancePoint,providerSnappedPoint,connectedGraphNodeId,entranceToSnapMeters,documentedOuterWidth,
    entranceId,alternativeEntrance,graphPoint,requestedToGraphMeters,experimentalConnector}=value;
  return {status,representativePoint,entrancePoint,providerSnappedPoint,connectedGraphNodeId,entranceToSnapMeters,documentedOuterWidth,
    entranceId,alternativeEntrance,graphPoint,requestedToGraphMeters,experimentalConnector};
}
function evidenceLegs(parts:{geometry:Position[];score:number}[]) {
  const legs:{geometry:Position[];recorded:boolean}[]=[];
  for(const part of parts){
    const recorded=part.score===0;
    const previous=legs.at(-1);
    const last=previous?.geometry.at(-1);
    if(previous&&last&&previous.recorded===recorded&&last[0]===part.geometry[0][0]&&last[1]===part.geometry[0][1])
      previous.geometry.push(...part.geometry.slice(1));
    else legs.push({geometry:[...part.geometry],recorded});
  }
  return legs;
}

function criticalGaps(route:Position[], origin:DisplayLastMeter,destination:DisplayLastMeter,
  segments:{kind:string;geometry:Position[];distance:number;missing:readonly string[];conflicts:readonly string[]}[]) {
  const result:CriticalGap[]=[];
  if(!documentedConnection(origin.status))result.push({kind:"origin",position:origin.entrancePoint??route[0],meters:0});
  let last:CriticalGap|undefined;
  for(const segment of segments){
    const kind=segment.kind;
    if((kind!=="crossing"&&kind!=="elevator"&&kind!=="entrance")||
        (kind!=="crossing"&&!segment.missing.length&&!segment.conflicts.length)){
      last=undefined;
      continue;
    }
    if(last?.kind===kind){last.meters+=segment.distance;continue;}
    last={kind,position:segment.geometry[0],meters:segment.distance};
    result.push(last);
  }
  if(!documentedConnection(destination.status))result.push({kind:"destination",position:destination.entrancePoint??route.at(-1)!,meters:0});
  return result;
}

function withSurvey(base:Awaited<ReturnType<typeof phase7Graph>>,survey:SurveyData|null,at:Date){
  if(!survey)return base;
  const graph=mergeSurvey(base.graph,survey,at);
  if(graph===base.graph)return base;
  return {...base,graph,expanded:base.expanded?mergeSurvey(base.expanded,survey,at):null,
    byNode:new Map([...base.byNode,...graph.points.map(point=>[point.id,point] as const)])};
}

export async function POST(request:Request) {
  let input:ReturnType<typeof parseExternalSearch>;
  try{
    if(request.headers.get("sec-fetch-site")==="cross-site")return respond({routes:[],providers:[]},403);
    input=parseExternalSearch(await readBoundedJson(request,4096));
  }catch(error){
    if(error instanceof RequestBodyTooLarge)return respond({routes:[],providers:[],reason:"요청 데이터가 너무 큽니다."},413);
    input=null;
  }
  if(!input)return respond({routes:[],providers:[],reason:"신촌 생활권의 유효한 출발지와 목적지를 선택해 주세요."},400);
  const settings=input;
  try{
    const replayAt=input.localOnly?process.env.MODUIEUM_ROUTE_REPLAY_AT:undefined;
    const base=await phase7Graph(),at=new Date(replayAt??(input.departAt?input.departAt+":00+09:00":Date.now()));
    // Offline replays must stay reproducible, so they never read live survey data.
    const survey=replayAt?null:await approvedSurvey();
    const candidate=withSurvey(base,survey,at);
    const dimensions={maxKerbMeters:input.maxKerbMeters,minWidthMeters:input.minWidthMeters};
    const options={wheelchair:input.wheelchair,wheelchairType:input.wheelchairType,personalized:true,...dimensions,
      wheelchairMode:input.wheelchair?(input.verifiedOnly?"verified" as const:input.wheelchairMode??"balanced"):undefined,
      allowSteps:!input.avoidSteps,preferElevator:input.preferElevator,maxSlope:input.maxSlope,maxDistance:input.maxDistance};
    const schedule=new Map<string,boolean>();
    const closed=(tags:{opening_hours?:string})=>{
      const rule=tags.opening_hours;
      if(!rule)return false;
      let value=schedule.get(rule);
      if(value===undefined){value=entranceOpening(rule,at)==="closed";schedule.set(rule,value);}
      return value;
    };
    const allowedAt=(edge:typeof candidate.graph.edges[number])=>
      !closed(edge.tags)&&!closed(candidate.byNode.get(edge.from)?.tags??{})&&!closed(candidate.byNode.get(edge.to)?.tags??{});
    const admitted=(graph:typeof candidate.graph)=>({...graph,edges:graph.edges.filter(allowedAt)});
    let admittedCore:ReturnType<typeof admitted>|undefined;
    const getCore=()=>admittedCore??=admitted(candidate.graph);
    const timing:Record<string,number>={};
    const nearbyAudit:Record<string,{indexed:number;nearestEligibleMeters:number|null;widerDiagnosticMeters:number|null}>={};
    const originType=endpointType(input.origin),destinationType=endpointType(input.destination);
    const outdoor=(type:string)=>type==="OUTDOOR_POINT"||type==="PLACE_APPROACH";
    const resolve=(endpoint:RouteEndpoint, useOutdoor:boolean,radius=35,limit=3)=>{
      const original=phase8Endpoint(useOutdoor?{position:endpoint.position}:endpoint,candidate.byNode,candidate.entrances,at,input!.wheelchair);
      // Outdoor access uses admitted ground-level graph nodes without adding a connector.
      const started=performance.now();
      const search=(radius:number)=>new Map([...indexedOutdoorEdges(candidate.graph.edges,candidate.byNode,endpoint.position,radius)]
        .filter(([,edge])=>allowedAt(edge)));
      const nearby=useOutdoor?search(radius):new Map();
      const snaps=useOutdoor?outdoorCandidates(endpoint.position,nearby,candidate.byNode,options,radius,limit):[];
      timing.snap=(timing.snap??0)+performance.now()-started;
      if(replayAt&&useOutdoor)nearbyAudit[endpoint.position.join(",")]={indexed:nearby.size,
        nearestEligibleMeters:snaps[0]?.meters??null,widerDiagnosticMeters:snaps.length?null:
          outdoorCandidates(endpoint.position,search(120),candidate.byNode,options,120)[0]?.meters??null};
      const nodes=useOutdoor?snaps.map(s=>s.node):original.nodes;
      return {...original, snaps,nodes,requestPoint:useOutdoor?snaps[0]?.node.position??endpoint.position:original.requestPoint,
        trace:{...original.trace,mappedNodeIds:nodes.map(node=>node.id)},
        summary:(providerSnap?:Position|null,id?:string):DisplayLastMeter=>useOutdoor?
          outdoorLastMeter(endpoint,id?snaps.find(s=>s.node.id===id):snaps[0],providerSnap):original.summary(providerSnap,id)};
    };
    const needsOutdoorSnap=(endpoint:RouteEndpoint,type:string)=>outdoor(type)&&
      !(type==="PLACE_APPROACH"&&settings.allowApproach&&!settings.verifiedOnly&&isDaewooMainBuilding(endpoint));
    let start=resolve(input.origin,needsOutdoorSnap(input.origin,originType));
    let end=resolve(input.destination,needsOutdoorSnap(input.destination,destinationType));
    const entranceTrace=end.trace;
    let restrictedApproach=false;
    const approachRestrictions=new Set<RouteFailureCode>();
    const canApproach=input.allowApproach&&!input.verifiedOnly&&!end.trace.identityMismatch&&!outdoor(destinationType);
    if(canApproach&&end.blocked&&!start.blocked){
      restrictedApproach=true;
      for(const audit of end.trace.entranceAudit)for(const code of audit.codes)
        if(code!=="ENTRANCE_STATUS_UNKNOWN")approachRestrictions.add(code);
      end=resolve(input.destination,true);
    }
    const trace:NonNullable<ExternalSearchResponse["trace"]>={checkedAt:at.toISOString(),profile:input,
      origin:start.trace,destination:entranceTrace,pairs:[],officialNotice:replayAt?"offline_replay":"not_needed",
      timing,nearbyAudit};
    const snapTrace=(snaps:typeof start.snaps)=>snaps.map(({node,meters,documented,edgeIds,projection})=>({id:node.id,meters,documented,edgeIds,projection}));
    trace.outdoorSnaps={origin:snapTrace(start.snaps),destination:snapTrace(end.snaps)};
    const tracePayload=replayAt?{trace}:{};
    if(start.blocked||end.blocked){
      const codes=new Set<RouteFailureCode>();
      for(const endpoint of [start,end].filter(x=>x.blocked)){
        if(endpoint.trace.identityMismatch)codes.add("ENTRANCE_ID_MISMATCH");
        else for(const audit of endpoint.trace.entranceAudit)for(const code of audit.codes)codes.add(code);
      }
      return respond({routes:[],providers:[],movementStatus:"blocked",failureCodes:[...codes],...tracePayload,
        reason:codes.has("ENTRANCE_ID_MISMATCH")?"선택한 위치와 출입구 식별자가 일치하지 않습니다. 출입구를 다시 선택해 주세요.":
          codes.has("VERIFIED_ACCESSIBILITY_BLOCK")?"선택한 출입구에 현재 이동 조건과 맞지 않는 통행 제한이 기록돼 있습니다.":
            "요청한 시간은 선택한 출입구의 기록된 운영시간 밖입니다."});
    }
    const stationExits = {"phase7:sinchon":{station:"0240",exit:"3"},
      "phase7:ewha":{station:"0241",exit:"1"}} as const;
    const selectedExits = [start.place.placeId,end.place.placeId].flatMap((id,index) =>
      id === "phase7:sinchon" || id === "phase7:ewha" ? [{...stationExits[id],index}] : []);
    const notices = await Promise.allSettled((replayAt?[]:selectedExits).map(async ({station,exit,index}) =>
      hasActiveExitClosure(await cachedStationPublicData(station),exit)?index:null));
    if(selectedExits.length&&!replayAt)trace.officialNotice=notices.some(x=>x.status==="rejected")?"unavailable":"checked";
    const activeClosures=notices.flatMap(result=>result.status==="fulfilled"&&result.value!==null?[result.value]:[]);
    if(activeClosures.length){
      trace.officialNotice="active";
      if(canApproach&&!activeClosures.includes(0)){
        restrictedApproach=true;
        approachRestrictions.add("ENTRANCE_VERIFIED_CLOSED");
        end=resolve(input.destination,true);
        trace.outdoorSnaps.destination=snapTrace(end.snaps);
      }else return respond({routes:[],providers:[],movementStatus:"blocked",failureCodes:["ENTRANCE_VERIFIED_CLOSED"],...tracePayload,
      reason:"서울교통공사 공지에서 선택 출입구의 현재 폐쇄를 확인했습니다. 지하철 이동편의시설에서 공지를 확인하고 다른 출입구를 선택하세요."});
    }
    const profile=input.wheelchair?"wheelchair":"walk";
    const archived=input.wheelchair?await phase12Evidence():{};
    const policy=input.wheelchairMode?{...phase6Policy,alpha:wheelchairModes[input.wheelchairMode].weight}:phase6Policy;
    const approachOnly=restrictedApproach||destinationType==="PLACE_APPROACH"||destinationType==="INDOOR_DESTINATION";
    const graphStart=performance.now();
    let core=getCore(),expanded=candidate.expanded?admitted(candidate.expanded):null;
    const outdoorGraph=(graph:typeof candidate.graph)=>({...graph,edges:graph.edges.filter(edge=>
      edge.tags.moduieum_survey==="yes"||(!edge.tags.indoor||edge.tags.indoor==="no")&&edge.highway!=="corridor"&&edge.highway!=="elevator")});
    if(restrictedApproach||outdoor(originType)||outdoor(destinationType)){
      core=outdoorGraph(core);
      expanded=expanded?outdoorGraph(expanded):null;
    }
    const baseCore=core,baseExpanded=expanded;
    const items:Ranked[]=[];
    timing.graph=performance.now()-graphStart;
    const searchStart=performance.now();
    let localFailure="endpoint";
    let usedExperimentalConnector=false;
    const searchLocal=(fallback=false,experimental=false)=>{
      const snaps=[...start.snaps,...end.snaps];
      core=splitProjectedEdges(experimental?outdoorGraph(baseCore):baseCore,snaps);
      expanded=baseExpanded?splitProjectedEdges(experimental?outdoorGraph(baseExpanded):baseExpanded,snaps):null;
      const edges=new Map((expanded??core).edges.map(edge=>[edge.id,edge]));
      const primaryRouter=settings.wheelchair||fallback?prepareRouting(core,options):null;
      let expandedRouter:ReturnType<typeof prepareRouting>|undefined;
      // The walking search below keeps to fully documented paths whenever one exists, so an approved
      // through-building route (its outdoor link is unverified) would never be compared. Offer it as well.
      const surveyRouter=!settings.wheelchair&&!fallback&&core.edges.some(edge=>edge.tags.moduieum_survey==="yes")?
        prepareRouting(core,options):null;
      for(const a of start.nodes){
        for(const b of end.nodes){
          const primary=primaryRouter?.candidates(a.id,b.id,fallback);
          const extra=primary&&!primary.length&&expanded?(expandedRouter??=prepareRouting(expanded,options)).candidates(a.id,b.id,fallback):undefined;
          const baseline=!fallback&&(!primary||!primary.length&&!extra?.length)?planRoute(core,a.id,b.id,options):undefined;
          const secondary=!fallback&&!primary?.length&&!extra?.length&&!baseline?.primary&&expanded?
            planRoute(expanded,a.id,b.id,options):undefined;
          localFailure=secondary?.reason??baseline?.reason??localFailure;
          if(replayAt)trace.pairs.push({originId:a.id,destinationId:b.id,
            candidateCount:primary?.length||extra?.length||Number(Boolean(baseline?.primary??secondary?.primary)),
            failure:secondary?.reason??baseline?.reason});
          const through=surveyRouter?.route([a.id],[b.id]);
          for(const local of [...(primary?.length?primary:extra?.length?extra:
            [baseline?.primary??secondary?.primary,baseline?.alternative??secondary?.alternative]),
            through?.segments.some(segment=>edges.get(segment.id)?.tags.moduieum_survey==="yes")?through:undefined]){
            if(!local)continue;
            const surveyed=local.segments.some(segment=>edges.get(segment.id)?.tags.moduieum_survey==="yes");
            const knowledge=assessLocalContext(local,edges,candidate.byNode);
            const origin=displayLastMeter(start.summary(null,a.id)),destination=displayLastMeter(end.summary(null,b.id));
            const connectorMeters=(origin.experimentalConnector?.meters??0)+(destination.experimentalConnector?.meters??0);
            if(settings.maxDistance!==undefined&&local.distance+connectorMeters>settings.maxDistance)continue;
            const unknownRatio=local.uncertainty?.unknownRatio??local.segments.reduce((n,x)=>n+(x.wheelchair===null?x.distance:0),0)/local.distance;
            const segments=knowledge.segments.map((s,i)=>({...s,geometry:local.positions.slice(i,i+2)}));
            // Surveyed doors and approved running elevators need no "check this" marker.
            const surveyNodes=new Set(local.segments.filter(s=>edges.get(s.id)?.tags.moduieum_survey==="yes").flatMap(s=>[s.from,s.to]));
            const gapSegments=segments.map((segment,i)=>{
              const tags=edges.get(segment.edgeId)?.tags;
              const piece=local.segments[i];
              const checked=!segment.conflicts.length&&(
                segment.kind==="entrance"&&(surveyNodes.has(piece.from)||surveyNodes.has(piece.to))||
                tags?.moduieum_survey==="yes"&&tags.operational_status==="yes"&&piece.type==="elevator");
              return checked?{...segment,kind:"surveyed" as const}:segment;
            });
            items.push({cost:local.distance*(1+policy.alpha*knowledge.score),display:{
              id:"phase55:"+local.segments.map(segment=>segment.id).join("-"),source:"phase55",profile,
              geometry:local.positions,distance:local.distance,seconds:local.seconds,unknownRatio,
              originConnected:documentedConnection(origin.status),destinationConnected:documentedConnection(destination.status),
              warnings:[secondary?.primary||extra?.length?"근거 확장 그래프":"OSM 후보 스냅샷",
                ...(surveyed?["건물 내부 통과 구간 포함 · 현장 조사 자료, 바깥 길 연결부는 미확인"]:[])],attribution:"© OpenStreetMap contributors",
              lastMeter:{origin,destination},evidenceScore:knowledge.score,
              usesElevator:local.segments.some(s=>s.type=="elevator"),
              routeAssessment:assessRouteEvidence(local.segments.flatMap(s=>s.passage?[s.passage]:[]),{
                originConnected:documentedConnection(origin.status),destinationConnected:documentedConnection(destination.status),
                allFactsVerified:local.verification.unverified===0&&knowledge.score===0,
                segmentDistances:local.segments.map(s=>s.distance),
              }),
              unknownItems:knowledge.missing.slice(0,5),knownSteps:local.constraints.steps>0?true:null,
              dataUpdatedAt:snapshot,
              evidenceLegs:evidenceLegs(segments.map((s,i)=>({...s,score:local.segments[i].passage?.unresolved.length?1:s.score}))),
              criticalGaps:criticalGaps(local.positions,origin,destination,gapSegments),
              survey:survey&&surveyed?surveyGuide(local.segments.map(s=>s.id),local.positions,survey):undefined,
              ...(settings.wheelchair?{segmentRisks:segments.map((segment,i)=>{
                const evidenceId=edges.get(segment.edgeId)?.parentEdgeId??segment.edgeId;
                const audit=evaluateArchivedEvidence(segment.facts,archived[evidenceId]??[],options);
                return evaluateWheelchairSegment(segment.edgeId,local.positions[i],segment.distance,segment.kind,
                  audit.observations,local.segments[i].passage,options,audit.failed);
              })}:{}),
              observedObstacles:knowledge.segments.filter(s=>s.facts.some(f=>f.attribute==="barrier"&&f.value!=="no")).length,
            }});
          }
        }
      }
    };
    searchLocal();
    if(!items.length&&input.allowApproach&&!input.verifiedOnly&&!request.signal.aborted){
      const withConnector=(resolved:typeof start)=>{
        const last=resolved.summary();
        const node=last.entranceId?candidate.byNode.get(last.entranceId):undefined;
        if(!node||resolved.blocked||resolved.trace.identityMismatch||restrictedApproach||
          resolved.trace.entranceAudit.some(audit=>audit.entranceId===node.id&&audit.codes.some(code=>code!=="ENTRANCE_STATUS_UNKNOWN")))return resolved;
        const point={position:node.position};
        const nearby=resolve(point,true,experimentalConnectorLimit);
        const snaps=nearby.snaps.filter(snap=>allowsExperimentalConnector(node.tags,node.position,snap.node.position,
          candidate.connectorObstacles,candidate.connectorBarriers));
        if(!snaps.length)return resolved;
        return {...resolved,snaps,nodes:snaps.map(snap=>snap.node),
          summary:(_provider?:Position|null,id?:string):DisplayLastMeter=>{
            const snap=snaps.find(snap=>snap.node.id===id);
            return snap?{...outdoorLastMeter(point,snap),entrancePoint:node.position,entranceId:node.id,
              experimentalConnector:{from:node.position,to:snap.node.position,meters:snap.meters}}:last;
          }};
      };
      const originalStart=start,originalEnd=end,originalCore=core,originalExpanded=expanded;
      start=withConnector(start);
      end=withConnector(end);
      if(start!==originalStart||end!==originalEnd){
        searchLocal(true,true);
        usedExperimentalConnector=items.length>0;
        if(!usedExperimentalConnector){start=originalStart;end=originalEnd;core=originalCore;expanded=originalExpanded;}
      }
      if(!usedExperimentalConnector){
        const widerStart=needsOutdoorSnap(input.origin,originType)?resolve(input.origin,true,120,5):start;
        const widerEnd=needsOutdoorSnap(input.destination,destinationType)?resolve(input.destination,true,120,5):end;
        const added=(next:typeof start,previous:typeof start)=>next.nodes.some(node=>!previous.nodes.some(old=>old.id===node.id));
        if(added(widerStart,start)||added(widerEnd,end)){
          start=widerStart;
          end=widerEnd;
          trace.outdoorSnaps={origin:snapTrace(start.snaps),destination:snapTrace(end.snaps)};
          searchLocal(true);
        }
      }
    }
    timing.searchAndEvidence=performance.now()-searchStart;
    function diagnose():ExternalSearchResponse["diagnostics"] {
      const partial=prepareRouting(expanded??core,options);
      const from=start.nodes.map(point=>point.id),to=end.nodes.map(point=>point.id);
      if(replayAt&&from.length&&to.length)trace.graph=diagnoseRouting(expanded??core,from.slice(0,3),to.slice(0,3),options);
      return {localFailure,originMapped:!!from.length,destinationMapped:!!to.length,
        originPartial:from.length?partial.partial(from,settings.destination.position)?.positions??[]:[],
        destinationPartial:to.length?partial.partial(to,settings.origin.position,true)?.positions??[]:[]};
    }
    const rankedResponse=(itemsForRanking:Ranked[])=>{
      for(const item of itemsForRanking){
        const route=item.display;
        if(route.lastMeter)route.movement={status:movementStatus(route.lastMeter.origin,route.lastMeter.destination,approachOnly),
          originType,destinationType,facilityEntryVerified:false,originAccess:route.originConnected?"connected":"unverified",
          destinationEntry:restrictedApproach?"restricted":destinationType==="OUTDOOR_POINT"?"not_requested":"unverified",
          outdoor:{meters:route.distance,estimatedSeconds:route.seconds,source:route.attribution,
            failedChecks:route.routeAssessment?.failed??[],unresolvedChecks:route.routeAssessment?.unresolved??[]}};
        if(approachOnly)route.destinationConnected=false;
      }
      if(!input.wheelchair)return {routes:alternatives(itemsForRanking,input!.preferElevator)};
      const started=performance.now();
      const result=rankWheelchairRoutes(itemsForRanking.map(item=>item.display),input!.wheelchairMode,input!.allowDetour);
      timing.ranking=(timing.ranking??0)+performance.now()-started;
      return {routes:result.routes,rankingSummary:result.summary};
    };
    let cachedRanking:ReturnType<typeof rankedResponse>|undefined;
    let lastRankedSize=-1;
    const currentRanking=()=>{
      if(!cachedRanking||lastRankedSize!==items.length){
        cachedRanking=rankedResponse(items);
        lastRankedSize=items.length;
      }
      return cachedRanking;
    };
    if(input.verifiedOnly){
      const ranked=rankedResponse(approachOnly?[]:items.filter(item=>item.display.routeAssessment?.classification==="A"));
      return respond({...ranked,providers:[],...tracePayload,movementStatus:ranked.routes[0]?.movement?.status??"no_route",
        diagnostics:ranked.routes.length?undefined:diagnose(),
        failureCodes:ranked.routes.length?undefined:["REQUEST_RESTRICTION"],
        reason:ranked.routes.length?undefined:"확인 전용 조건을 충족하는 로컬 경로가 없습니다."});
    }

    const knownOrigin=start.summary(),knownDestination=end.summary();
    const validation={personalized:true,...dimensions,wheelchair:input.wheelchair,avoidSteps:input.avoidSteps,maxSlope:input.maxSlope,maxDistance:input.maxDistance,
      verifiedOrigin:documentedConnection(knownOrigin.status)?knownOrigin.entrancePoint??undefined:undefined,
      verifiedDestination:documentedConnection(knownDestination.status)?knownDestination.entrancePoint??undefined:undefined,
      isClosed:closed};
    const providers:ExternalSearchResponse["providers"]=[];
    const rejectedChecks=new Set<CheckName>();
    let providerRejected=0;
    const localGeometries=items.map(item=>item.display.geometry);
    function includeProviderRoutes(routes:ExternalRoute[],recorded=false){
      const scored=routes.map(route=>{
        const validated=validateExternalRoute(route,candidate.index,validation);
        if(!validated.eligible)providerRejected++;
        if(!validated.eligible)for(const segment of validated.segments)
          for(const check of segment.passage?.failed??[])rejectedChecks.add(check);
        const context=assessExternalContext(validated,policy);
        return {context,item:{...validated,costBasis:{...validated.costBasis,u:context.score}}};
      });
      const contextById=new Map(scored.map(({item,context})=>[item.route.routeId,context]));
      const picked=settings.wheelchair?scored.filter(({item})=>item.eligible).map(({item})=>item):(()=>{
        const result=selectExternalRoutes(scored.map(x=>x.item),localGeometries,policy);
        return [result.recommended,...result.alternatives].filter(item=>item!==null);
      })();
      for(const item of picked){
        const route=item.route,context=contextById.get(route.routeId)!;
        const origin=displayLastMeter(start.summary(item.lastMeter.origin.providerSnappedPoint));
        const destination=displayLastMeter(end.summary(item.lastMeter.destination.providerSnappedPoint));
        const warnings:string[]=[];
        if(recorded)warnings.push("이전에 수집한 공급자 형상 · 해당 시점의 출처 데이터");
        if(item.warnings.includes("local_external_evidence_conflict")||context.conflicts.length)warnings.push("구간 근거 충돌");
        if(item.unknownRatio>0)warnings.push("휠체어 접근성 미확인 구간 포함");
        if(item.warnings.includes("stairs_unverified"))warnings.push("계단 유무 일부 미확인");
        if(item.warnings.includes("slope_unverified"))warnings.push("요청한 경사 한도 일부 미확인");
        const observations=item.segments.map(s=>s.evidence.steps);
        const knownSteps=observations.includes(true)?true:observations.length&&observations.every(x=>x===false)?false:null;
        items.push({cost:context.cost,display:{id:route.routeId,source:route.provider,profile,geometry:route.geometry,
          distance:route.distanceMeters,seconds:route.durationSeconds,unknownRatio:item.unknownRatio,
          originConnected:documentedConnection(origin.status),destinationConnected:documentedConnection(destination.status),
          lastMeter:{origin,destination},knownSteps,
          usesElevator:item.segments.some(s=>s.passage?.checks.elevatorOperation!==undefined),
          routeAssessment:assessRouteEvidence(item.segments.flatMap(s=>s.passage?[s.passage]:[]),{
            originConnected:documentedConnection(origin.status),destinationConnected:documentedConnection(destination.status),allFactsVerified:false,
            segmentDistances:item.segments.map(s=>s.distanceMeters),
          }),unknownItems:context.missing.slice(0,5),evidenceScore:context.score,
          warnings,attribution:route.attribution,dataUpdatedAt:/^\d{4}-\d{2}-\d{2}/.test(route.providerGraphVersion??"")?
            route.providerGraphVersion:null,collectedAt:route.sourceTimestamp,evidenceLegs:evidenceLegs(context.segments),
          criticalGaps:criticalGaps(route.geometry,origin,destination,context.segments.map((segment,index)=>({
            ...segment,kind:item.segments[index]?.passage?.checks.elevatorOperation!==undefined?"elevator":segment.kind}))),
          ...(settings.wheelchair?{segmentRisks:context.segments.map((segment,index)=>{
            const piece=item.segments[index];
            const saved=piece.alignment==="osm_way"&&piece.localEdgeIds.length===1?
              (archived[piece.localEdgeIds[0]]??[]).filter(fact=>fact.sourceType==="osm"&&
                fact.sourceId==="osm:way:"+piece.providerEvidence?.osmWayId&&fact.attribute!=="kerb"):[];
            const audit=evaluateArchivedEvidence(externalObservations(item,piece),saved,validation);
            return evaluateWheelchairSegment(route.routeId+":"+index,segment.geometry[0],segment.distance,
              piece.passage?.checks.elevatorOperation!==undefined?"elevator":segment.kind,
              audit.observations,piece.passage,validation,audit.failed);
          })}:{}),
          recordedProvider:recorded,
        }});
      }
      return picked.length;
    }
    if(!input.localOnly&&!usedExperimentalConnector&&!restrictedApproach&&(!outdoor(originType)||start.nodes.length)&&(!outdoor(destinationType)||end.nodes.length)){
      for(const name of ["ors","valhalla"] as const){
        if(request.signal.aborted)break;
        if(input.wheelchair&&currentRanking().routes.filter(route=>route.originConnected&&route.destinationConnected).length>=3)break;
        const answer=await requestExternal(name,profile,start.requestPoint,end.requestPoint);
        providers.push({provider:name,status:answer.status,attempted:answer.attempted,elapsedMs:answer.elapsedMs});
        if(answer.attempted)console.info("external-route",{
          provider:name,profile,status:answer.status,httpStatus:answer.httpStatus,elapsedMs:Math.round(answer.elapsedMs),
        });
        if(includeProviderRoutes(answer.routes))break;
      }
    }
    if((input.wheelchair||input.localOnly)&&!request.signal.aborted&&!items.some(item=>item.display.source!=="phase55")){
      const saved=await recordedLandmarkRoutes(start.place.placeId,end.place.placeId,profile);
      trace.savedCandidates=saved.length;
      if(saved.length)includeProviderRoutes(saved,true);
    }
    const ranked=currentRanking();
    const routes=ranked.routes;
    trace.rankingInput=items.length;
    trace.rankingOutput=routes.length;
    trace.geometryRejected=ranked.rankingSummary?.excluded.filter(x=>x.reason==="invalid_geometry").length??0;
    const codes:RouteFailureCode[]=[...approachRestrictions];
    if(!routes.length){
      if(!start.nodes.length&&outdoor(originType)||!end.nodes.length&&(outdoor(destinationType)||restrictedApproach))
        codes.push("OUTDOOR_NETWORK_NOT_FOUND");
      else if(!start.nodes.length||!end.nodes.length)codes.push("ENTRANCE_SNAP_FAILED");
      else if(localFailure==="disconnected"||localFailure==="isolated")codes.push("GRAPH_COMPONENT_DISCONNECTED");
      else if(["access","steps","wheelchair"].includes(localFailure))codes.push("VERIFIED_ACCESSIBILITY_BLOCK");
      else if(["slope","distance","dimensions","unverified"].includes(localFailure))codes.push("REQUEST_RESTRICTION");
      else codes.push("GRAPH_NO_VALID_PATH");
      if(providers.some(p=>p.attempted&&!["ok","no_route"].includes(p.status)))codes.push("PROVIDER_REQUEST_FAILED");
      if(providers.some(p=>p.status==="timeout"))codes.push("ROUTE_TIMEOUT");
      if(trace.savedCandidates===0&&input.localOnly)codes.push("PROVIDER_NO_CANDIDATE");
      if(trace.geometryRejected)codes.push("GEOMETRY_INVALID");
      if(items.length)codes.push("RANKING_REJECTED");
    }
    const unavailable=providers.every(p=>p.status==="unconfigured");
    // Surveyed entrances are only usable during their recorded hours; say so instead of silently skipping the elevator route.
    const closedPlaces=input.preferElevator&&survey&&!routes.some(route=>route.usesElevator)?closedSurveyPlaces(survey,at):[];
    const notice=closedPlaces.length?"엘리베이터가 있는 건물 내부 경로는 "+(input.departAt?"선택한 출발 시각에":"현재 시각에")+" 이용할 수 없어 제외했습니다. 출입 가능 시간: "+
      [...new Set(closedPlaces.map(place=>place.hours))].join(", "):undefined;
    return respond({...ranked,notice,...tracePayload,movementStatus:routes[0]?.movement?.status??(restrictedApproach?"blocked":"no_route"),
      failureCodes:[...new Set(codes)],providerRejected,providers,rejectedChecks:[...rejectedChecks],diagnostics:routes.length?undefined:diagnose(),reason:routes.length?undefined:
      codes.includes("OUTDOOR_NETWORK_NOT_FOUND")?"선택 위치 주변에서 이 조건에 맞는 실외 보행망 접속 후보를 찾지 못했습니다.":
      codes.includes("ENTRANCE_SNAP_FAILED")?"선택한 위치와 이어지는 보행 접속점을 확인하지 못했습니다.":
      codes.includes("GRAPH_COMPONENT_DISCONNECTED")?"현재 보행망에서 두 접속점 사이의 연결이 확인되지 않았습니다.":
      codes.includes("VERIFIED_ACCESSIBILITY_BLOCK")?"보행망에서 계단 또는 통행 제한을 제외한 경로를 찾지 못했습니다.":
      codes.includes("REQUEST_RESTRICTION")?"입력한 이동 조건을 충족하는 후보를 찾지 못했습니다.":
      codes.includes("ROUTE_TIMEOUT")?"외부 경로 공급자의 응답 시간이 초과됐습니다. 다시 조회해 주세요.":
      codes.includes("PROVIDER_REQUEST_FAILED")?"외부 경로 공급자 응답을 받지 못했습니다. 다시 조회해 주세요.":input.localOnly?
      "이어지는 후보를 찾지 못했습니다. 외부 경로 후보나 교통약자 이동지원 차량 안내를 확인해 주세요.":unavailable?
      "외부 경로 제공자가 설정되지 않았습니다. 선택한 장소의 자체 보행 접속을 확인하지 못했습니다.":
      "현재 조건을 충족하는 경로 후보를 확보하지 못했습니다. 출입구 접속 또는 공급자 상태를 확인해 주세요."});
  }catch{
    return respond({routes:[],providers:[],failureCodes:["UNKNOWN_FAILURE"],reason:"신촌 후보 데이터를 조회하지 못했습니다."},503);
  }
}
