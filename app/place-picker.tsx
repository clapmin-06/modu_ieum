"use client";

import { useEffect, useMemo, useState } from "react";
import { MapPin, SlidersHorizontal, X } from "lucide-react";
import { matchPhase7Landmarks } from "./phase7-landmarks";
import { CENTER, type Network, type Point, type Position } from "./network";
import { groupPlaces, namedNetworkPlaces, placeTerm, type Place, type PlaceGroup } from "./places";
import { publicAccessibilityPoints } from "./public-accessibility-points";
const searchCache=new Map<string,{expires:number;result:{query:string;places:Place[];error?:string}}>();

export function PlacePicker({title,network,onSelect,onUnlinked,onClose,onMap,onSupport,onResults,mapCenter,pinning,onPin}:{
  pinning:boolean;onPin():void;
  title:string;network?:Network;onSelect(place:PlaceGroup):void;onUnlinked(place:Place):void;onClose():void;onMap():void;onSupport():void;
  onResults(places:Place[]):void;
  mapCenter:Position;
}) {
  const [query,setQuery]=useState("");
  const [facilityFilter,setFacilityFilter]=useState("all");
  const [category,setCategory]=useState("");
  const [area,setArea]=useState<Position>();
  const [suggestion,setSuggestion]=useState(-1);
  const facilityOnly=facilityFilter==="listed";
  const rampOnly=facilityFilter==="ramp";
  const [remote,setRemote]=useState<{query:string;places:Place[];error?:string}>();
  const term=query.trim();
  const exactId=/^(?:OSM\s*노드\s*)?\d+$/i.test(term)?term.match(/\d+$/)?.[0]:undefined;
  const request=network&&!rampOnly&&!exactId&&(term.length!==1)?term:undefined;
  const requestKey=JSON.stringify([request,facilityOnly,category,area]);
  useEffect(()=>{
    if (request===undefined) return;
    const controller=new AbortController();
    const timer=window.setTimeout(async()=>{
      try {
        const params=new URLSearchParams({q:request,facility:facilityOnly?"listed":"",category,
          ...(area?{lng:String(area[0]),lat:String(area[1])}:{})});
        const cached=searchCache.get(requestKey);
        if(cached&&cached.expires>Date.now()){setRemote(cached.result);return;}
        const response=await fetch("/api/places?"+params,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
        const body=await response.json();
        if (!response.ok) throw Error(body.error||"카카오 장소 검색에 실패했습니다.");
        if (!controller.signal.aborted){
          const result={query:requestKey,places:body.places,
            error:body.status==="provider_unavailable"?"외부 검색에 연결할 수 없어 저장된 장소 자료를 표시합니다.":undefined};
          if(searchCache.size>=32)searchCache.delete(searchCache.keys().next().value!);
          searchCache.set(requestKey,{expires:Date.now()+20_000,result});
          setRemote(result);
        }
      } catch (failure) {
        if (!controller.signal.aborted) setRemote({query:requestKey,places:[],error:failure instanceof DOMException&&failure.name==="TimeoutError"?
          "장소 검색 응답 시간이 초과됐습니다. 검색어를 다시 입력해 주세요.":failure instanceof Error?failure.message:"장소 검색에 실패했습니다."});
      }
    },request?350:0);
    return ()=>{window.clearTimeout(timer);controller.abort();};
  },[request,requestKey,facilityOnly,category,area]);
  const local=useMemo(()=>network?namedNetworkPlaces(network.points,network.edges):[],[network]);
  const current=remote?.query===requestKey?remote:undefined;
  const {groups,unlinked}=useMemo(()=>{
    if (!network) return {groups:[],unlinked:[]};
    const needle=placeTerm(term);
    if (rampOnly) return {groups:[],unlinked:publicAccessibilityPoints.filter(point=>
      point.rampReported && placeTerm(point.name).includes(needle)).map((point):Place=>({
      id:"public-entrance:"+point.id,name:point.name+" 공개 출입구",position:point.position,
      source:"서울시 보행자 출입구 자료",dataUpdatedAt:point.date??undefined,evidenceNote:point.note,
    }))};
    const score=(p:Place)=>placeTerm(p.name)===needle||placeTerm(p.address??"")===needle?0
      :placeTerm(p.name).startsWith(needle)?1:2;
    const near=(p:Place)=>(p.position[0]-CENTER[0])**2+(p.position[1]-CENTER[1])**2;
    const matched=local.filter(p=>!needle||placeTerm(p.name+" "+(p.address??"")).includes(needle))
      .sort((a,b)=>score(a)-score(b)||near(a)-near(b));
    const landmarks=matchPhase7Landmarks(term);
    const listed=(current?.places??[]).filter(place=>!facilityOnly||place.id.startsWith("oa23030:"));
    const candidates=(facilityOnly||category||area?[]:matched).sort((a,b)=>score(a)-score(b));
    const ranked=groupPlaces(candidates,network.points,network.edges).slice(0,8);
    const unlinked=[...new Map([...(facilityOnly||category||area?[]:landmarks),...listed].map(place=>[place.id,place])).values()].slice(0,12);
    return {groups:ranked,unlinked};
  },[network,local,term,current,facilityOnly,rampOnly,category,area]);
  useEffect(()=>{onResults(term||category||area?unlinked:[]);return ()=>onResults([]);},[unlinked,term,category,area,onResults]);
  const node=!facilityOnly&&!rampOnly&&exactId&&network?.points.find(point=>point.kind==="node"&&point.id===exactId);
  const selectNode=(point:Point)=>onSelect({place:{id:point.id,name:point.name,position:point.position,source:point.source},node:point,meters:0,alternatives:[]});
  const pending=request!==undefined&&!current;
  const help=!network?"보행 데이터를 불러오는 중입니다.":pending?"장소를 검색하고 있습니다.":current?.error??(!groups.length&&!unlinked.length&&!node?"가까운 보행 지점이 있는 장소를 찾지 못했습니다. 지도에서 지점을 선택할 수 있어요.":"");
  return <div className="picker place-picker" id="endpoint-picker" onKeyDown={event=>{if(event.key==="Escape"){event.stopPropagation();onClose();}}}>
    <label htmlFor="point-search">{title} 검색</label>
    <div className="search-row"><input id="point-search" autoFocus autoComplete="off" role="combobox" aria-expanded={unlinked.length>0}
      aria-controls="place-suggestions" aria-autocomplete="list" aria-activedescendant={unlinked[suggestion]?"place-suggestion-"+suggestion:undefined}
      placeholder="예: 중앙도서관, 연세로 50" value={query} maxLength={100}
      onChange={e=>{setQuery(e.target.value);setSuggestion(-1);}}
      onKeyDown={event=>{
        if(!unlinked.length)return;
        if(event.key==="ArrowDown"||event.key==="ArrowUp"){
          event.preventDefault();setSuggestion(i=>i<0?(event.key==="ArrowDown"?0:unlinked.length-1):
            (i+(event.key==="ArrowDown"?1:-1)+unlinked.length)%unlinked.length);
        }else if(event.key==="Enter"&&unlinked[suggestion]){event.preventDefault();onUnlinked(unlinked[suggestion]);}
      }}/>
      <button type="button" onClick={onClose} aria-label="지점 선택 닫기"><X size={16}/></button>
    </div>
    {pinning&&<p role="status" style={{margin:"4px 0",fontSize:14}}>지도에서 원하는 위치를 누르면 그 자리에 핀이 놓입니다.</p>}
    <div className="place-picker-actions">
      <button type="button" className="use-map" onClick={onMap}><MapPin size={14} aria-hidden="true"/> 지도에서 선택</button>
      <button type="button" className="use-map" aria-pressed={pinning} onClick={onPin}><MapPin size={14} aria-hidden="true"/> {pinning?"핀 찍기 취소":"지도에 핀 찍기"}</button>
      <details className="place-picker-options">
        <summary><SlidersHorizontal size={14} aria-hidden="true"/> 검색 옵션{(facilityFilter!=="all"||category||area)&&<span className="place-filter-active">적용 중</span>}</summary>
        <div className="place-picker-filters">
    {!rampOnly&&!facilityOnly&&<><label>장소 유형 <select value={category} onChange={e=>{setCategory(e.target.value);setSuggestion(-1);}}>
      <option value="">모든 유형</option>{["카페","식당","상점","공공시설","우체국","약국"].map(kind=><option key={kind}>{kind}</option>)}
    </select></label><button type="button" className="secondary-action" onClick={()=>{setArea(mapCenter);setSuggestion(-1);}}>지도 중심 주변 검색</button>
    {area&&<button type="button" className="secondary-action" onClick={()=>setArea(undefined)}>주변 제한 해제</button>}</>}
    <label>접근성 검색 필터 <select value={facilityFilter} onChange={event=>{
      setRemote(undefined);setFacilityFilter(event.target.value);
    }}>
      <option value="all">모든 장소</option>
      <option value="listed">서울시 장애인 편의시설 등록 목록</option>
      <option value="ramp">공개 자료에 경사로 설치가 기록된 출입구</option>
    </select></label>
    {facilityOnly&&<p className="route-note">시설명이나 주소를 입력하세요. 개별 편의시설과 휠체어 접근성은 확인된 상세 자료가 필요합니다.</p>}
          <button type="button" className="use-map" onClick={()=>{onClose();onSupport();}}>교통약자 이동지원</button>
        </div>
      </details>
    </div>
    {help&&<p role="status">{help}</p>}
    {node&&<button type="button" className="use-map" onClick={()=>selectNode(node)}>{node.name}</button>}
    {groups.length>0&&<ul aria-label="보행 지점별 장소 검색 결과">{groups.map(group=>
      <li key={group.node.id}><button type="button" className="place-result" onClick={()=>onSelect(group)}>
        <MapPin size={15} aria-hidden="true"/>
        <span><strong>{group.place.name}</strong>
          {group.place.address&&group.place.address!==group.place.name&&<small>{group.place.address}</small>}
          <small>{group.place.source} · 인근 보행 지점{group.meters>=1?" 약 "+Math.round(group.meters)+"m":""}</small>
          {group.place.dataUpdatedAt&&<small>서울시 목록 갱신 {group.place.dataUpdatedAt} · 개별 시설 접근성 미확인</small>}
          {group.alternatives.length>0&&<small>같은 지점 · {group.alternatives.slice(0,2).map(p=>p.name).join(", ")}
            {group.alternatives.length>2?" 외 "+(group.alternatives.length-2)+"곳":""}</small>}
        </span>
      </button></li>)}</ul>}
    {unlinked.length>0&&<ul id="place-suggestions" role="listbox" aria-label="장소 좌표 검색 결과">{unlinked.map((place,index)=>
      <li key={place.id} id={"place-suggestion-"+index} role="option" aria-selected={suggestion===index}><button type="button" className="place-result" onClick={()=>onUnlinked(place)}>
        <MapPin size={15} aria-hidden="true"/>
        <span><strong>{place.name}</strong>{place.address&&<small>{place.address}</small>}
          <small>{place.category?place.category+" · ":""}{place.source} · {place.entranceId?"확인된 OSM 출입구":place.id.startsWith("phase8:")?"여러 OSM 출입구의 경로 비교":"보행 접속 미확인"}</small>
          {place.openingHours&&<small>출처의 운영시간 기록 {place.openingHours}</small>}
          <small>위도 {place.position[1].toFixed(5)} · 경도 {place.position[0].toFixed(5)}</small>
          {place.dataUpdatedAt&&<small>자료 기준 {place.dataUpdatedAt}</small>}
          {place.evidenceNote&&<small>{place.evidenceNote}</small>}</span>
      </button></li>)}</ul>}
  </div>;
}
