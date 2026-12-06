"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Footprints, Layers3, Map as MapIcon, MapPin, MessageCircle, Navigation, RotateCw, X } from "lucide-react";
import CampusMap from "./campus-map";
import { RouteControls } from "./route-controls";
import { MobilityPanel } from "./mobility-panel";
import { MobilitySupportPanel } from "./mobility-support-panel";
import {supportAreaForPosition,supportPosition,type SupportCenter} from "./mobility-support";
import { compareWheelchairRoutes, planRoute } from "./routing";
import { assessWheelchair } from "./wheelchair";
import { resolveTravelPoints, routeInput, type Conditions } from "./mobility-chat";
import { applyExtracted, changePoint, createTravel,profileConditions,recoverSessionPreferences,sessionPreferences,switchProfile, updateConditions } from "./travel-state";
import { PlaceAccessibility } from "./place-accessibility";
import { MetroElevatorPanel } from "./metro-elevator-panel";
import { PlacePicker } from "./place-picker";
import { matchPhase7Landmarks } from "./phase7-landmarks";
import type { ExternalSearchResponse, RouteEndpoint } from "./external-route-types";
import { groupPlaces, type Place, type PlaceGroup } from "./places";
import { accessLabels, CENTER, lanes, types, type Edge, type Network, type Point, type Position } from "./network";

type Pick = "start" | "end";
const titles = {start:"출발지", end:"목적지"};
const defaultFilters = {walk:false, steps:false, unknown:false};
const fieldLabels:Record<string,string>={slope:"경사",kerb:"연석",width:"폭",surface:"노면",smoothness:"노면 상태",
  crossing:"횡단",entrance:"출입구",steps:"계단",ramp:"경사로",barrier:"장애물",elevator:"승강기",
  wheelchair:"휠체어 통행",admission:"보행 허용",access:"보행 허용",elevatorOperation:"승강기 운행",elevatorLevels:"승강기 연결 층"};
function requestFailure(error:unknown){
  return error instanceof DOMException&&error.name==="TimeoutError"?"경로 계산 응답 시간이 초과됐습니다. 다시 조회해 주세요.":
    error instanceof TypeError?"네트워크 연결 문제로 경로를 조회하지 못했습니다. 연결을 확인해 주세요.":
    "경로 API에서 후보를 가져오지 못했습니다. 다시 조회해 주세요.";
}

export default function Campus({kakaoKey}: {kakaoKey: string}) {
  const [data, setData] = useState<Network>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [request, setRequest] = useState(0);
  const [filters, setFilters] = useState(defaultFilters);
  const [mobile, setMobile] = useState<"map" | "chat">("map");
  const [pick, setPick] = useState<Pick>();
  const [pinSlot, setPinSlot] = useState<Pick>();
  const [legendOpen, setLegendOpen] = useState(false);
  const [endpointLabels,setEndpointLabels] = useState<Partial<Record<Pick,PlaceGroup>>>({});
  const [unlinkedPlaces,setUnlinkedPlaces] = useState<Partial<Record<Pick,Place>>>({});
  const [searchPins,setSearchPins]=useState<Place[]>([]);
  const [mapCenter,setMapCenter]=useState<Position>(CENTER);
  const [outdoorScope,setOutdoorScope]=useState<string>();
  const [external,setExternal] = useState<{key:string;pending:boolean;response?:ExternalSearchResponse;error?:string}>();
  const [externalChoice,setExternalChoice] = useState<string|null>();
  const [departAt,setDepartAt]=useState("");
  const [alternateRequest,setAlternateRequest]=useState<string>();
  const [profileResult,setProfileResult]=useState<{key:string;text:string}>();
  const externalRequest=useRef<AbortController|null>(null);
  const [travel,setTravel] = useState(createTravel);
  const [preferencesReady,setPreferencesReady]=useState(false);
  const [detail, setDetail] = useState<{point?: Point; edge?: Edge}>();
  const [showPublicPoints,setShowPublicPoints] = useState(false);
  const [showBuildings,setShowBuildings] = useState(false);
  const [showPublicWalk,setShowPublicWalk] = useState(false);
  const [showPublicCrossings,setShowPublicCrossings] = useState(false);
  const [supportCenter,setSupportCenter] = useState<SupportCenter>();
  useEffect(()=>{
    let live=true;
    queueMicrotask(()=>{
      if(!live)return;
      try{setTravel(recoverSessionPreferences(sessionStorage.getItem("moduieum.travel.v1")));}catch{}
      setPreferencesReady(true);
    });
    return ()=>{live=false;};
  },[]);
  useEffect(()=>{
    if(preferencesReady)try{sessionStorage.setItem("moduieum.travel.v1",JSON.stringify(sessionPreferences(travel)));}catch{}
  },[travel,preferencesReady]);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/network",{signal:controller.signal,cache:"no-store"}).then(async response => {
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "보행 데이터를 불러오지 못했습니다.");
      setData(body);
    }).catch((e: Error) => {
      if (!controller.signal.aborted) setError(e.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  },[request]);

  const resetView = useCallback(() => {
    setExternalChoice(undefined);setAlternateRequest(undefined);
  }, []);
  const select = useCallback((point:Point, slot:Pick, place?:PlaceGroup) => {
    const grouped=place??(point.kind==="building"&&data?groupPlaces([{
      id:point.id,name:point.name,position:point.position,source:point.source,
    }],data.points,data.edges)[0]:undefined);
    if (point.kind==="building"&&!grouped) return;
    setOutdoorScope(undefined);
    setUnlinkedPlaces(places=>({...places,[slot]:undefined}));
    setEndpointLabels(labels=>({...labels,[slot]:grouped}));
    setTravel(state=>changePoint(state,slot,grouped?.node.id??point.id));
    setPick(undefined);resetView();
  }, [data,resetView]);
  const selectUnlinked = useCallback((place:Place, slot:Pick) => {
    const exact=data?.points.find(p=>p.kind==="node"&&p.id===place.entranceId);
    if(exact){
      select(exact,slot,{place,node:exact,meters:0,alternatives:[]});
    }else{
      setOutdoorScope(undefined);
      setEndpointLabels(labels=>({...labels,[slot]:undefined}));
      setUnlinkedPlaces(places=>({...places,[slot]:place}));
      setTravel(state=>changePoint(state,slot));
      setPick(undefined);resetView();
    }
  },[data,select,resetView]);
  // A free pin: routing starts or ends at the clicked position itself, not at a listed place.
  const dropPin=useCallback((position:Position)=>{
    if(!pick)return;
    selectUnlinked({id:"pin:"+pick,name:"지도에서 찍은 위치 ("+position[1].toFixed(5)+", "+position[0].toFixed(5)+")",position,source:"사용자 지정 위치"},pick);
    setPinSlot(undefined);setDetail(undefined);
  },[pick,selectUnlinked]);
  const selectSearchPin=useCallback((place:Place)=>{if(pick)selectUnlinked(place,pick);},[pick,selectUnlinked]);
  const chooseProfile = (profile:"solo"|"accompanied") => {
    setTravel(state=>switchProfile(state,profile));resetView();
  };
  const changeConditions = (patch:Partial<Conditions>) => {
    setTravel(state=>updateConditions(state,patch));resetView();
  };
  const acceptConditions = (previous:Conditions,next:Conditions) => {
    setTravel(state=>applyExtracted(state,previous,next));resetView();
  };
  const showMobile = (tab:"map"|"chat") => {
    setMobile(tab);
    requestAnimationFrame(()=>document.getElementById(tab==="map"?"map-title":"chat-title")?.focus({preventScroll:true}));
  };
  const {input,endpoints,result,comparison}=useMemo(()=>{
    const points=data?.points??[];
    const picked={start:points.find(p=>p.id===travel.points.start),end:points.find(p=>p.id===travel.points.end)};
    const {conditions}=travel;
    const resolved=resolveTravelPoints(conditions,points,picked);
    const label=(point:Point|undefined,slot:Pick,explicit:string|null)=>{
      const place=endpointLabels[slot];
      return !explicit&&place&&point&&point.id===place.node.id?{...point,name:place.place.name}:point;
    };
    const endpoints={
      start:label(resolved.start??(conditions.origin===null?picked.start:undefined),"start",conditions.origin),
      end:label(resolved.end??(conditions.destination===null?picked.end:undefined),"end",conditions.destination),
    };
    const input=routeInput(conditions,points,picked);
    const wheelchairComparison=input.ready&&data&&input.options.wheelchairMode
      ? compareWheelchairRoutes(data,input.start.id,input.end.id,input.options) : undefined;
    const result=input.ready&&data
      ? wheelchairComparison&&input.options.wheelchairMode?wheelchairComparison.results[input.options.wheelchairMode]
        : planRoute(data,input.start.id,input.end.id,input.options)
      : undefined;
    const compare=(profile:"solo"|"accompanied")=>{
      const alternative=profileConditions(travel,profile);
      const fields=["wheelchair","avoidSteps","avoidSteep","maxSlope","maxDistance","wheelchairMode","wheelchairType","maxKerbMeters","minWidthMeters","preferElevator"] as const;
      if(fields.every(key=>alternative[key]===conditions[key])) return {conditions:alternative,result};
      const context=routeInput(alternative,points,picked);
      return {conditions:alternative,result:context.ready&&data?planRoute(data,context.start.id,context.end.id,context.options):undefined};
    };
    return {input,endpoints,result,comparison:{solo:compare("solo"),accompanied:compare("accompanied")}};
  },[data,travel,endpointLabels]);
  const route=result?.primary;
  const selectedPlace=(slot:Pick) => {
    const named=slot==="start"?travel.conditions.origin:travel.conditions.destination;
    if(named)return matchPhase7Landmarks(named,true)[0];
    return unlinkedPlaces[slot]??endpointLabels[slot]?.place;
  };
  const routeEndpoint=(slot:Pick):RouteEndpoint|undefined=>{
    const place=selectedPlace(slot), node=endpoints[slot];
    if(place){
      if(place.id.startsWith("pin:"))return {position:place.position,type:"OUTDOOR_POINT"};
      const catalogued=/^phase[78]:/.test(place.id);
      const placeId=/^[a-zA-Z0-9:_-]{1,100}$/.test(place.id)?place.id:undefined;
      return {position:place.position,placeId,entranceId:place.entranceId,
        type:(!catalogued&&!place.entranceId)||place.id==="phase7:yonseiro"?"PLACE_APPROACH":undefined};
    }
    return node?{position:node.position,type:"OUTDOOR_POINT"}:undefined;
  };
  const origin=routeEndpoint("start"), destination=routeEndpoint("end");
  const scopeKey=JSON.stringify({origin,destination});
  const exterior=outdoorScope===scopeKey;
  const mapEndpoint=(slot:Pick,request:RouteEndpoint|undefined):Point|undefined=>{
    const place=selectedPlace(slot);
    return place&&request?{id:place.id,position:request.position,name:place.name,source:place.source,kind:"building"}:endpoints[slot];
  };
  const supportOrigin = selectedPlace("start")?.address ?? (origin ? supportAreaForPosition(origin.position) : "");
  const supportDestination = selectedPlace("end")?.address ?? (destination ? supportAreaForPosition(destination.position) : "");
  const openSupport = () => {
    showMobile("map");
    const panel=document.querySelector<HTMLDetailsElement>("#mobility-support");
    if (panel) {panel.open=true;panel.scrollIntoView({block:"nearest"});panel.querySelector("summary")?.focus();}
  };
  const accessPlace=(slot:Pick):Place|undefined=>{
    const place=selectedPlace(slot),point=endpoints[slot];
    return place??(point&&{id:/^\d+$/.test(point.id)?"osm:node:"+point.id:point.id,
      name:point.name,position:point.position,source:point.source});
  };
  const routePayload=(c:typeof travel.conditions)=>({origin,destination:exterior&&destination?
    {position:destination.position,type:"PLACE_APPROACH" as const}:destination,allowApproach:true,wheelchair:c.wheelchair===true,
    avoidSteps:c.avoidSteps===true,wheelchairMode:c.wheelchair===true?c.wheelchairMode??"balanced":undefined,
    verifiedOnly:c.wheelchair===true&&c.wheelchairMode==="verified",allowDetour:c.allowDetour??undefined,
    walkingAid:c.walkingAid??undefined,preferElevator:c.preferElevator===true?true:undefined,departAt:departAt||undefined,maxSlope:c.maxSlope??undefined,maxDistance:c.maxDistance??undefined,
    wheelchairType:c.wheelchairType??undefined,maxKerbMeters:c.maxKerbMeters??undefined,minWidthMeters:c.minWidthMeters??undefined});
  const externalPayload=JSON.stringify(routePayload(travel.conditions));
  const autoAlternate=alternateRequest===externalPayload;
  const compareProfiles=async(signal?:AbortSignal)=>{
    if(!origin||!destination)return "출발지와 목적지를 먼저 선택해 주세요.";
    const profiles=[profileConditions(travel,"solo"),profileConditions(travel,"accompanied")];
    if(profiles.some(c=>c.avoidSteep===true&&c.maxSlope===null))return "비교에 적용할 최대 경사(%)를 입력해 주세요.";
    const bodies=profiles.map(c=>JSON.stringify({...routePayload(c),localOnly:true}));
    const lookup=async(body:string)=>{
      const res=await fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},body,signal});
      if(!res.ok)throw Error("이동 조건을 비교하지 못했습니다.");
      return (await res.json() as ExternalSearchResponse).routes[0];
    };
    const first=lookup(bodies[0]),second=bodies[0]===bodies[1]?first:lookup(bodies[1]);
    const routes=await Promise.all([first,second]);
    const labels=["혼자","동행"];
    return routes.map((r,i)=>r?`${labels[i]} ${r.distance.toFixed(1)}m · 약 ${Math.ceil(r.seconds/60)}분 · ${
      r.movement?.status==="approach_only"?"실외 접근":r.movement?.status==="complete_connected"?"양 끝 접속 근거":"접속 미확인"} · 정보 확보율 ${
      Math.round((r.ranking?.coverage??0)*100)}% · 미확인 거리 ${Math.round(r.unknownRatio*100)}%`:labels[i]+" 후보 없음").join("\n")+
      (routes[0]&&routes[1]&&routes[0].id===routes[1].id?"\n두 조건에서 같은 경로가 1순위입니다.":
        "\n각 프로필에 입력된 조건으로 비교했습니다.");
  };
  useEffect(()=>()=>externalRequest.current?.abort(),[externalPayload]);
  const readyForWheelchair=!!origin&&!!destination&&travel.conditions.wheelchair===true&&
    !(travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null);
  const readyForOutdoor=!!origin&&!!destination&&(exterior||origin.type==="OUTDOOR_POINT"||origin.type==="PLACE_APPROACH"||
    destination.type==="OUTDOOR_POINT"||destination.type==="PLACE_APPROACH")&&
    !(travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null);
  useEffect(()=>{
    if(!readyForWheelchair&&!readyForOutdoor&&!autoAlternate)return;
    const controller=new AbortController();
    externalRequest.current=controller;
    void fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({...JSON.parse(externalPayload),localOnly:true}),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12_000)])})
      .then(async response=>{
        if(!response.ok)throw new Error();
        const body=await response.json() as ExternalSearchResponse;
        if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,response:body});
      }).catch(error=>{
        if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,error:requestFailure(error)});
      });
    return ()=>controller.abort();
  },[externalPayload,readyForWheelchair,readyForOutdoor,autoAlternate]);
  const shownExternal=external?.key===externalPayload?external:undefined;
  const rankedRoutes=shownExternal?.response?.routes.slice(0,1);
  const diagnostics=shownExternal?.response?.diagnostics;
  const showReference=!!origin&&!!destination&&!route&&shownExternal?.response?.routes.length===0;
  const displayExternal=externalChoice===null?undefined:
    rankedRoutes?.find(r=>r.id===externalChoice)??(autoAlternate?rankedRoutes?.[0]:
      readyForWheelchair||readyForOutdoor?rankedRoutes?.[0]:undefined);
  const findExternal=async(localOnly=false)=>{
    externalRequest.current?.abort();
    const controller=new AbortController();
    externalRequest.current=controller;
    setExternalChoice(undefined);
    setExternal({key:externalPayload,pending:true});
    try{
      const response=await fetch("/api/external-routes",{method:"POST",headers:{"Content-Type":"application/json"},
        body:localOnly?JSON.stringify({...JSON.parse(externalPayload),localOnly:true}):externalPayload,
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15_000)])});
      const body=await response.json() as ExternalSearchResponse;
      if(controller.signal.aborted)return;
      if(!response.ok){
        setExternal({key:externalPayload,pending:false,error:body.reason??"경로 후보를 조회하지 못했습니다."});
        return;
      }
      setExternal({key:externalPayload,pending:false,response:body});
      if((!route||readyForWheelchair)&&body.routes[0]){
        setExternalChoice(body.routes[0].id);
      }
    }catch(error){
      if(!controller.signal.aborted)setExternal({key:externalPayload,pending:false,error:requestFailure(error)});
    }
  };
  const usePlaceRouting=!!origin&&!!destination&&(!endpoints.start||!endpoints.end);
  const missingSlope=travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null;
  const question=usePlaceRouting&&!missingSlope?undefined:
    loading?"보행 데이터를 불러오는 중입니다.":error?"지도 데이터를 다시 불러와 주세요.":input.ready?undefined:input.question;
  const handlePoint = useCallback((point: Point) => {
    setDetail({point});
    if (pick) select(point,pick);
  },[pick,select]);
  const handleEdge = useCallback((edge: Edge) => setDetail({edge}),[]);
  const closePicker = () => {
    const slot=pick;
    setPick(undefined);
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".endpoint-row."+slot+" .endpoint-choice")?.focus());
  };
  const adjoining = useMemo(() => detail?.point?.kind === "node"
    ? data?.edges.filter(e=>e.from===detail.point?.id||e.to===detail.point?.id) ?? [] : [],
    [data,detail]);
  const buildingLink=useMemo(()=>{
    const point=detail?.point;
    return data&&point?.kind==="building"?groupPlaces([{
      id:point.id,name:point.name,position:point.position,source:point.source,
    }],data.points,data.edges)[0]:undefined;
  },[data,detail]);
  const selected = detail?.edge;
  const selectedEvidence=selected&&travel.conditions.wheelchair===true
    ? route?.segments.find(segment=>segment.id===selected.id)?.evidence??assessWheelchair(selected) : undefined;
  const detailName = detail?.point?.name ?? selected?.tags["name:ko"] ?? selected?.tags.name
    ?? (selected ? types[selected.highway] ?? selected.highway : "");
  const typeText = selected ? types[selected.highway] ?? selected.highway
    : detail?.point?.kind === "building" ? "건물"
    : [...new Set(adjoining.map(e => types[e.highway] ?? e.highway))].join(" · ") || "보행 지점";
  const wheelchair = (flag: boolean | null) => flag === null ? "미확인" : flag ? "통행 가능" : "통행 불가";
  const buildingWheelchair = detail?.point?.tags?.wheelchair;
  const wheelchairText = selected ? wheelchair(selected.wheelchair)
    : detail?.point?.kind === "building" ? wheelchair(buildingWheelchair === "yes" ? true : buildingWheelchair === "no" ? false : null)
    : adjoining.length ? [...new Set(adjoining.map(e=>wheelchair(e.wheelchair)))].join(" · ") : "미확인";
  const status = selected?.status ?? detail?.point?.status;
  const statusText = status === "verified" ? "검증됨" : status === "rejected" ? "검증 반려" : "미검증";
  const retry = () => { setLoading(true);setError("");resetView();setData(undefined);setRequest(value=>value+1); };

  return <div className="shell">
    <a href="#planner-title" className="skip-nav">이동 조건과 경로로 건너뛰기</a>
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><Footprints size={22}/></div>
        <div><strong>모두이음</strong><span>캠퍼스 접근성 지도</span></div>
      </div>
      <div className="campus-site"><MapPin size={16}/> 연세대학교 신촌캠퍼스</div>
    </header>
    <div className="mobile-tabs" aria-label="모바일 화면 전환">
      <button aria-pressed={mobile==="map"} aria-controls="map-pane" onClick={()=>showMobile("map")}><MapIcon size={17}/> 지도</button>
      <button aria-pressed={mobile==="chat"} aria-controls="chat-pane" onClick={()=>showMobile("chat")}><MessageCircle size={17}/> AI 채팅</button>
    </div>
    <main className={"workspace mobile-"+mobile}>
      <section id="map-pane" className="map-panel" aria-labelledby="map-title" aria-busy={loading}>
        <CampusMap kakaoKey={kakaoKey} data={data} filters={filters}
          onCenter={setMapCenter}
          searchPins={pick?searchPins:[]} onSearchPin={selectSearchPin}
          supportCenter={supportCenter} onClearSupport={()=>setSupportCenter(undefined)}
          showPublicPoints={showPublicPoints} showBuildings={showBuildings}
          showPublicWalk={showPublicWalk} showPublicCrossings={showPublicCrossings}
          endpoints={[mapEndpoint("start",origin),mapEndpoint("end",destination)]} route={displayExternal ? undefined : route}
          externalRoute={displayExternal} diagnostics={diagnostics} showReference={showReference}
          onPoint={handlePoint} onEdge={handleEdge} onPin={pick&&pinSlot===pick?dropPin:undefined}/>
        <div className="map-heading">
          <div className="map-heading-icon"><MapIcon size={19}/></div>
          <div><h1 id="map-title" tabIndex={-1}>캠퍼스 보행 지도</h1><p>연세대학교 신촌캠퍼스</p></div>
        </div>
        <div className="legend">
          <button type="button" className="legend-title" aria-expanded={legendOpen} aria-controls="legend-items"
            onClick={()=>setLegendOpen(open=>!open)}><Layers3 size={16}/> 지도 레이어 <span aria-hidden="true">{legendOpen?"▾":"▸"}</span></button>
          <div id="legend-items" className="legend-items" hidden={!legendOpen}>
          {(Object.keys(lanes) as (keyof typeof lanes)[]).map(key=>
            <button className="filter" key={key} aria-pressed={filters[key]} onClick={()=>setFilters(f=>({...f,[key]:!f[key]}))}>
              <i className={key}/>{lanes[key].label}
            </button>)}
          <button className="filter" aria-pressed={showPublicPoints} onClick={()=>setShowPublicPoints(value=>!value)}>
            공공 출입구·승강기 자료
          </button>
          <button type="button" className="filter" aria-pressed={showBuildings} onClick={()=>setShowBuildings(value=>!value)}>건물 이름</button>
          <button type="button" className="filter" aria-pressed={showPublicWalk} onClick={()=>setShowPublicWalk(v=>!v)}>공공 보행망 후보</button>
          <button type="button" className="filter" aria-pressed={showPublicCrossings} onClick={()=>setShowPublicCrossings(v=>!v)}>공공 횡단보도</button>
          {(showPublicWalk||showPublicCrossings)&&<div className="wheelchair-legend">
            주요 거점 주변 자료 · 출입구 접속과 양쪽 연석은 미확인
            {showPublicWalk&&<><br/><a href="https://data.seoul.go.kr/dataList/OA-21208/A/1/datasetView.do" target="_blank" rel="noreferrer">서울특별시 도보망 · 공공누리 1유형</a></>}
            {showPublicCrossings&&<><br/><a href="https://data.seoul.go.kr/dataList/OA-22906/S/1/datasetView.do" target="_blank" rel="noreferrer">서울특별시 횡단보도 · 기준 2026-03-20</a></>}
          </div>}
          <button type="button" className="filter" onClick={openSupport}>교통약자 이동지원</button>
          {displayExternal&&<div className="wheelchair-legend">
            {displayExternal.source==="phase55"?"추천 경로":"외부 보행 후보"}<br/>
            ! 표시는 접속 미확인 지점
          </div>}
          {route?.uncertainty&&!displayExternal&&<div className="wheelchair-legend"><i/> 명시 가능 구간<br/><i/> 접근성 미확인 구간</div>}
          </div>
        </div>
        <div className="data-state" role="status">
          {loading ? "보행 데이터 불러오는 중" : error ? <>
            <span>{error}</span><button className="retry" aria-label="데이터 다시 불러오기" onClick={retry}><RotateCw size={15}/></button>
          </> : data?.mode==="snapshot" ? <>
            <span><strong>로컬 OSM 스냅샷</strong><small>{data.reason}</small></span>
            <button className="retry" aria-label="Supabase 다시 조회" onClick={retry}><RotateCw size={15}/></button>
          </> : <span><strong>보행 데이터</strong> · {data?.edges.length.toLocaleString("ko-KR")}개 구간</span>}
        </div>
        <div className="attribution"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></div>
        {detail && <aside className="detail" aria-label="선택한 위치 정보">
          <button className="close" aria-label="위치 정보 닫기" onClick={()=>setDetail(undefined)}><X size={19}/></button>
          <strong>{detailName}</strong>
          <dl>
            <dt>길 종류</dt><dd>{typeText}</dd>
            <dt>휠체어 통행</dt><dd>{wheelchairText}</dd>
            <dt>경사</dt><dd>{selected?.slope != null ? typeof selected.slope==="number" ? selected.slope+"%" : selected.slope : "미확인"}</dd>
            {selected && <><dt>보행 접근</dt><dd>{accessLabels[selected.access] ?? selected.access}</dd></>}
            <dt>데이터 출처</dt><dd>{detail.point?.source ?? selected?.source} · {statusText}</dd>
            {selectedEvidence&&<>
              <dt>휠체어 판정</dt><dd>{selectedEvidence.state==="verified_accessible"?"통행 가능 기록 있음":selectedEvidence.state==="verified_inaccessible"?"통행 제한":"미확인"}</dd>
              <dt>판정 근거</dt><dd>{selectedEvidence.reasons.join(", ")||"통행 가능 기록 있음"}</dd>
              <dt>지도 원본 번호</dt><dd>{selected?.id.split(":")[0]}</dd>
              <dt>데이터 기준</dt><dd>{selectedEvidence.snapshotAt??"미기록"}</dd>
            </>}
          </dl>
          {detail.point?.kind==="building"&&<PlaceAccessibility key={detail.point.id} title="이 장소"
            place={{id:detail.point.id,name:detail.point.name,position:detail.point.position,source:detail.point.source}}/>}
          {detail.point?.kind==="building"&&data&&!buildingLink&&<p className="route-note">이 건물 주변의 경로용 보행 지점을 찾지 못했습니다.</p>}
          {detail.point && (detail.point.kind==="node"||buildingLink) && <div className="detail-actions">
            <button onClick={()=>select(detail.point!,"start",buildingLink)}>출발지로 선택</button>
            <button onClick={()=>select(detail.point!,"end",buildingLink)}>목적지로 선택</button>
          </div>}
        </aside>}
      </section>

      <aside className="sidebar">
        <section className="planner" aria-labelledby="planner-title">
          <div className="section-top"><div className="section-icon"><Navigation size={18}/></div><h2 id="planner-title" tabIndex={-1}>이동 지점 선택</h2></div>
          <div className="endpoint-fields">
            {(["start","end"] as const).map(slot => <div className={"endpoint-row " + slot} key={slot}>
              <span className="endpoint-dot"><MapPin size={15}/></span>
              <button className="endpoint-choice" aria-expanded={pick===slot} aria-controls={pick===slot?"endpoint-picker":undefined} onClick={()=>setPick(current=>current===slot?undefined:slot)}>
                <b>{titles[slot]}</b><span className="endpoint-summary">
                  <span>{selectedPlace(slot)?.name ?? endpoints[slot]?.name ?? (slot==="start"?travel.conditions.origin:travel.conditions.destination) ?? titles[slot]+"를 선택하세요"}</span>
                  {endpointLabels[slot]&&endpoints[slot]?.name===endpointLabels[slot]?.place.name&&
                    <small>{endpointLabels[slot]?.place.address??"인근 보행 지점"}</small>}
                </span><ArrowRight size={15}/>
              </button>
              {(selectedPlace(slot)||endpoints[slot]||(slot==="start"?travel.conditions.origin:travel.conditions.destination)) && <button className="clear-point" aria-label={titles[slot]+" 지우기"} onClick={()=>{setTravel(state=>changePoint(state,slot));setEndpointLabels(labels=>({...labels,[slot]:undefined}));setUnlinkedPlaces(places=>({...places,[slot]:undefined}));resetView();}}><X size={15}/></button>}
            </div>)}
          </div>
          {pick&&<PlacePicker key={pick} title={titles[pick]} network={data}
            mapCenter={mapCenter}
            onSelect={place=>{select(place.node,pick,place);setDetail(undefined);requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(".endpoint-row."+pick+" .endpoint-choice")?.focus());}}
            onUnlinked={place=>{selectUnlinked(place,pick);setDetail(undefined);}}
            pinning={pinSlot===pick}
            onPin={()=>{setPinSlot(current=>current===pick?undefined:pick);showMobile("map");document.getElementById("map-title")?.scrollIntoView({block:"nearest"});}}
            onClose={closePicker} onSupport={openSupport} onResults={setSearchPins}/>}
          <p className="route-note">장소를 선택하면 지도에 인근 보행 지점을 표시합니다. 건물 출입구까지의 연결은 확인되지 않았습니다.</p>
          <RouteControls
            canCalculate={!missingSlope&&(usePlaceRouting||!!(data&&endpoints.start&&endpoints.end))}
            calculating={shownExternal?.pending===true}
            conditions={travel.conditions} profile={travel.profile} question={question}
            result={displayExternal?undefined:result}
            departAt={departAt} onDepartAt={setDepartAt}
            onConditions={changeConditions} onProfile={chooseProfile}
            onCalculate={()=>{
              if(origin&&destination&&(usePlaceRouting||readyForWheelchair||readyForOutdoor||!route)){void findExternal(true);return;}
              setExternalChoice(null);document.getElementById("route-results-title")?.focus();
            }}/>
          <section aria-label="신촌 보행 후보" className="route-results">
            {displayExternal&&<div className="route-card" role="status">
              <strong>추천 경로 · {(displayExternal.distance/1000).toFixed(2)}km · 약 {Math.ceil(displayExternal.seconds/60)}분</strong>
              {(!displayExternal.originConnected||!displayExternal.destinationConnected)&&
                <span>{displayExternal.lastMeter?.origin.experimentalConnector||displayExternal.lastMeter?.destination.experimentalConnector?
                  "주황색 점선은 현장 연결이 확인되지 않은 출입구 접속입니다.":
                  "출발지 또는 목적지까지의 접속은 미확인입니다."}</span>}
              <span>{displayExternal.profile==="wheelchair"?"예상 시간 · 현장 통행 미검증":"예상 시간"} · {displayExternal.attribution}</span>
            </div>}
            {displayExternal?.survey&&displayExternal.survey.steps.length>0&&<section aria-label="현장 조사 구간 안내" className="route-card" style={{maxHeight:360,overflowY:"auto"}}>
              <strong>건물 통과 · 현장 조사 구간 안내</strong>
              <span>지도의 보라색 선과 번호가 아래 순서입니다. 번호를 누르면 사진이 뜹니다. 점선은 바깥 길과 잇는 미확인 부분입니다.</span>
              <ol style={{margin:"8px 0",paddingLeft:20,display:"grid",gap:10}}>
                {displayExternal.survey.steps.map(step=><li key={step.id} id={"survey-"+step.id} tabIndex={-1}>
                  <b>{step.title}</b>
                  {step.details.map((text,i)=><div key={i}>{text}</div>)}
                  {step.photos.length>0&&<div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:4}}>
                    {step.photos.map((url,i)=><a key={url} href={url} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage URL */}
                      <img src={url} alt={step.title+" 사진 "+(i+1)} loading="lazy" width={110} height={82} style={{objectFit:"cover",borderRadius:6}}/>
                    </a>)}
                  </div>}
                </li>)}
              </ol>
            </section>}
            {shownExternal?.response?.notice&&<p className="route-note" role="status">{shownExternal.response.notice}</p>}
            {shownExternal?.pending&&<p role="status">보행 후보를 계산 중입니다.</p>}
            {shownExternal?.error&&<p className="route-note" role="status">{shownExternal.error}</p>}
            {shownExternal?.response?.routes.length===0&&<p className="route-note" role="status">
              {showReference?<><strong>연결 참고도</strong>{" · 주황색 점선은 실제 보행 연결과 통행 가능 여부가 확인되지 않은 구간입니다."}</>:
                shownExternal.response.reason||"추가 보행 후보를 찾지 못했습니다."}
            </p>}
            <MetroElevatorPanel />
            {(readyForWheelchair||readyForOutdoor)&&!shownExternal&&<p role="status">보행 후보를 계산 중입니다.</p>}
            {exterior&&<p className="route-note">목적지 주변만 별도로 검색 중입니다. <button type="button" onClick={()=>setOutdoorScope(undefined)}>원래 목적지 조건으로 돌아가기</button></p>}
            <MobilitySupportPanel key={JSON.stringify([supportOrigin,supportDestination,origin?.position,travel.conditions.wheelchair])}
              origin={supportOrigin} destination={supportDestination} position={origin?.position}
              wheelchair={travel.conditions.wheelchair===true}
              notice={shownExternal?.response?.rejectedChecks?.includes("elevatorOperation")?
                "승강기 운행 제한이 기록된 보행 후보를 제외했습니다. 차량 대안을 조회할 수 있습니다.":
                result?.reason==="steps"||result?.reason==="access"||result?.reason==="distance"?
                "선택한 이동 조건에 맞는 보행 경로를 찾지 못했습니다. 차량 대안을 조회할 수 있습니다.":
                travel.conditions.wheelchair===true&&origin&&destination&&(!result?.primary||result.primary.level==="candidate")?
                  "접근성이 확인된 휠체어 경로가 확보되지 않았습니다. 차량 대안도 비교할 수 있습니다.":undefined}
              onMap={center=>{
                if (!supportPosition(center.position)) return;
                setSupportCenter(center);showMobile("map");document.getElementById("map-title")?.scrollIntoView({block:"nearest"});
              }}/>
            <button type="button" className="find-route" onClick={()=>void findExternal()}
              disabled={!origin||!destination||shownExternal?.pending===true||
                (travel.conditions.avoidSteep===true&&travel.conditions.maxSlope===null)}>
              {shownExternal?.pending?"후보 조회 중":"외부 보행 후보도 조회"}
            </button>
            <button type="button" className="secondary-action" disabled={!origin||!destination}
              onClick={()=>{void compareProfiles().then(text=>setProfileResult({key:externalPayload,text}))
                .catch(()=>setProfileResult({key:externalPayload,text:"이동 조건 비교 요청에 실패했습니다."}));}}>혼자·동행 경로 비교</button>
            {profileResult?.key===externalPayload&&<pre className="route-note" style={{whiteSpace:"pre-wrap"}}>{profileResult.text}</pre>}
            <p className="route-note">외부 후보 또는 장소 접근성을 조회하면 선택한 위치 좌표를 공급자에게 보낼 수 있습니다.</p>
            {(["start","end"] as const).map(slot=>{
              const place=accessPlace(slot);
              return place&&<PlaceAccessibility key={slot+place.id} title={titles[slot]} place={place} entrance={!!place.entranceId}/>;
            })}
            {shownExternal?.response?.routes.length===0&&<div>
              <button type="button" className="secondary-action" onClick={()=>setPick("end")}>주변 다른 장소 검색</button>
              {!exterior&&destination&&<button type="button" className="secondary-action" onClick={()=>setOutdoorScope(scopeKey)}>목적지 주변 실외 접근만 조회</button>}
            </div>}
            {!!shownExternal?.response?.rejectedChecks?.length&&<p className="route-note">알려진 통행 제약으로 제외한 후보 · {
              shownExternal.response.rejectedChecks.map(key=>fieldLabels[key]??key).join(", ")}</p>}
          </section>
        </section>
        <MobilityPanel supportAreas={{origin:supportOrigin,destination:supportDestination}} onSupport={openSupport}
          selected={{start:selectedPlace("start")??endpoints.start,end:selectedPlace("end")??endpoints.end}} conditions={travel.conditions} comparison={comparison}
          current={result} externalCandidate={displayExternal??(!result?.primary?rankedRoutes?.[0]:undefined)}
          rankedRoutes={rankedRoutes} routeFailure={shownExternal?.response?.reason}
          onPlace={place=>selectUnlinked(place,"end")}
          onCompare={compareProfiles}
          routeOrigin={origin}
          onDetourAlternative={()=>{changeConditions({allowDetour:true});
            setAlternateRequest(JSON.stringify(routePayload({...travel.conditions,allowDetour:true})));}}
          onRanked={id=>{setExternalChoice(id);showMobile("map");}}
          question={question} onApply={acceptConditions}
          onClear={()=>{setTravel(state=>({...createTravel(),points:state.points}));resetView();}} onMap={()=>showMobile("map")}
          onShow={()=>{setExternalChoice(null);setDetail(undefined);showMobile("map");}}/>
      </aside>
    </main>
  </div>;
}
