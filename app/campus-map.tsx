"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LocateFixed, Minus, Plus } from "lucide-react";
import { CENTER, lane, lanes, nearest, type Edge, type Network, type Point, type Position } from "./network";

import type { Route } from "./routing";
import type { DisplayRoute, ExternalSearchResponse } from "./external-route-types";
import type {Place} from "./places";
import { providerMapPoint } from "./external-input";
import { routeReference } from "./route-reference";

const laneOrder = {unknown:0,walk:1,steps:2};
const accessColor=(state:string)=>state==="verified_accessible"?"#087557":"#a35c09";
const externalColor = "#0b6ef6";
const routeColor = (route: Route) => route.level === "candidate" ? "#a35c09" : "#5143b3";
type Coord = { getLat(): number; getLng(): number };
type Bounds = { extend(point:Coord):void };
type Overlay = { setMap(map: KakaoMap | null): void };
type KakaoMap = { setCenter(point: Coord): void; getCenter():Coord; setBounds(bounds:Bounds,top:number,right:number,bottom:number,left:number):void;
  getLevel(): number; setLevel(level: number): void; relayout(): void };
type SDK = {
  load(callback: () => void): void;
  LatLng: new (lat: number, lng: number) => Coord;
  LatLngBounds: new () => Bounds;
  Map: new (element: HTMLElement, options: { center: Coord; level: number }) => KakaoMap;
  Polyline: new (options: Record<string, unknown>) => Overlay;
  CustomOverlay: new (options: Record<string, unknown>) => Overlay;
  event: {
    addListener(target: KakaoMap | Overlay, name: string, callback: (event: {latLng: Coord}) => void): void;
    removeListener(target: KakaoMap | Overlay, name: string, callback: (event: {latLng: Coord}) => void): void;
    preventMap(): void;
  };
};
type KakaoWindow = Window & { kakao?: { maps: SDK } };
let sdkPromise: Promise<SDK> | undefined;

function loadSDK(key: string) {
  if (!sdkPromise) {
    sdkPromise = new Promise<SDK>((resolve, reject) => {
      const script = document.createElement("script");
      const sdkUrl = new URL("https://dapi.kakao.com/v2/maps/sdk.js");
      sdkUrl.search = new URLSearchParams({ appkey: key, autoload: "false" }).toString();
      script.src = sdkUrl.href;
      script.async = true;
      const fail = () => {
        window.clearTimeout(timer);
        script.remove();
        reject(new Error("카카오 지도 로딩에 실패했습니다. JavaScript 키, 등록된 웹 도메인 및 네트워크를 확인해 주세요."));
      };
      const timer = window.setTimeout(fail, 8500);
      script.onerror = fail;
      script.onload = () => {
        const maps = (window as KakaoWindow).kakao?.maps;
        if (!maps?.load) { fail(); return; }
        maps.load(() => {
          window.clearTimeout(timer);
          resolve(maps);
        });
      };
      document.head.append(script);
    }).catch(error => { sdkPromise = undefined; throw error; });
  }
  return sdkPromise;
}

const project = ([x,y]: Position) => [500 + (x - CENTER[0]) * 55_000, 390 - (y - CENTER[1]) * 69_000];
const unproject = (x: number, y: number): Position => [CENTER[0] + (x-500)/55_000, CENTER[1] - (y-390)/69_000];

import { publicAccessibilityPoints } from "./public-accessibility-points";
import {supportPosition,type SupportCenter} from "./mobility-support";
import municipal from "../data/phase1/sinchon-expansion/phase10/map_public_evidence.json" with {type:"json"};

const surveyColor="#7b2cbf";
function showSurveyStep(id:string){
  const item=document.getElementById("survey-"+id);
  item?.scrollIntoView({block:"center",behavior:"smooth"});item?.focus({preventScroll:true});
}

function surveyPopup(step:{title:string;photos:string[]},number:number,onClose:()=>void){
  const box=document.createElement("div");
  box.setAttribute("role","dialog");box.setAttribute("aria-label",number+"번 장소 사진");
  box.style.cssText="width:260px;max-height:300px;overflow-y:auto;background:#fff;border:2px solid "+surveyColor+
    ";border-radius:10px;padding:8px;font-size:12px;box-shadow:0 4px 12px #0005;white-space:normal;cursor:default";
  // Clicks inside the popup must not reach the map underneath.
  const hold=()=>(window as unknown as {kakao?:{maps:{event:{preventMap():void}}}}).kakao?.maps.event.preventMap();
  box.addEventListener("click",event=>{event.stopPropagation();hold();});
  const head=document.createElement("div");
  head.style.cssText="display:flex;justify-content:space-between;gap:8px;align-items:start;margin-bottom:6px";
  const title=document.createElement("strong");
  title.textContent=number+". "+step.title;
  const button=document.createElement("button");
  button.type="button";button.textContent="✕";button.setAttribute("aria-label","사진 닫기");
  button.style.cssText="border:0;background:none;cursor:pointer;font-size:14px";
  button.onclick=onClose;
  head.append(title,button);box.append(head);
  if(!step.photos.length){
    const empty=document.createElement("p");
    empty.textContent="이 장소에 공개된 사진이 없습니다.";box.append(empty);
  }
  step.photos.forEach((url,i)=>{
    const link=document.createElement("a");
    link.href=url;link.target="_blank";link.rel="noreferrer";link.title="새 창에서 크게 보기";
    const image=document.createElement("img");
    image.src=url;image.alt=step.title+" 사진 "+(i+1);
    image.style.cssText="display:block;width:100%;border-radius:6px;margin-top:4px";
    link.append(image);box.append(link);
  });
  return box;
}

export default function CampusMap({kakaoKey, data, filters, endpoints, route, externalRoute, externalAlternatives, diagnostics, showReference, showPublicPoints, showBuildings, showPublicWalk, showPublicCrossings, supportCenter, onClearSupport, onPoint, onEdge,searchPins,onSearchPin,onCenter,onPin}: {
  kakaoKey: string; data?: Network; filters: Record<keyof typeof lanes, boolean>;
  endpoints: [Point | undefined, Point | undefined]; route?: Route; externalRoute?:DisplayRoute;
  externalAlternatives?:DisplayRoute[];
  diagnostics?:ExternalSearchResponse["diagnostics"];
  showReference:boolean;
  showPublicPoints: boolean;
  showBuildings: boolean;
  showPublicWalk: boolean;
  showPublicCrossings: boolean;
  supportCenter?: SupportCenter;
  onClearSupport():void;
  onPoint(point: Point): void; onEdge(edge: Edge): void;
  searchPins:Place[];onSearchPin(place:Place):void;
  onCenter(position:Position):void;
  /** When set, the next map click drops a pin exactly there instead of picking a network point. */
  onPin?(position:Position):void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const pin = useRef(onPin);
  useEffect(()=>{pin.current=onPin;},[onPin]);
  const [instance, setInstance] = useState<{sdk: SDK; map: KakaoMap}>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(()=>{
    if(!instance||!searchPins.length)return;
    const {sdk,map}=instance;
    map.setCenter(new sdk.LatLng(...providerMapPoint(searchPins[0].position)));
    const overlays=searchPins.map(place=>{
      const button=document.createElement("button");
      button.type="button";button.className="endpoint-pin start";
      button.textContent="•";button.title=place.name;
      button.setAttribute("aria-label",place.name+" 검색 결과");
      button.onclick=event=>{event.stopPropagation();onSearchPin(place);};
      return new sdk.CustomOverlay({map,position:new sdk.LatLng(...providerMapPoint(place.position)),content:button,zIndex:15});
    });
    return ()=>overlays.forEach(overlay=>overlay.setMap(null));
  },[instance,searchPins,onSearchPin]);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState<Position>(CENTER);
  useEffect(()=>{
    if(!instance){onCenter(center);return;}
    const {sdk,map}=instance;
    const report=()=>{const p=map.getCenter();onCenter([p.getLng(),p.getLat()]);};
    sdk.event.addListener(map,"idle",report);
    report();
    return ()=>sdk.event.removeListener(map,"idle",report);
  },[instance,center,onCenter]);
  const points = useMemo(() => new Map(data?.points.map(point => [point.id, point])), [data]);
  const paths = useMemo(() => data?.edges.flatMap(edge => {
    const a = points.get(edge.from), b = points.get(edge.to);
    return a && b && filters[lane(edge)] ? [{edge, a, b}] : [];
  }) ?? [], [data, points, filters]);

  useEffect(() => {
    if (!kakaoKey) return;
    let alive = true;
    let observer: ResizeObserver | undefined;
    let cancelTiles: (() => void) | undefined;
    loadSDK(kakaoKey).then(sdk => {
      if (!alive || !container.current) return;
      const element = container.current;
      const map = new sdk.Map(element, {center: new sdk.LatLng(CENTER[1], CENTER[0]), level: 4});
      observer = new ResizeObserver(() => {
        if (element.clientWidth && element.clientHeight) map.relayout();
      });
      observer.observe(element);
      const ready = () => {
        cancelTiles?.();
        if (alive) setInstance({sdk, map});
      };
      const timer = window.setTimeout(() => {
        cancelTiles?.();
        observer?.disconnect();
        element.replaceChildren();
        if (alive) setError("카카오 지도 타일을 불러오지 못했습니다. 네트워크를 확인해 주세요.");
      }, 8500);
      cancelTiles = () => {
        window.clearTimeout(timer);
        sdk.event.removeListener(map, "tilesloaded", ready);
      };
      sdk.event.addListener(map, "tilesloaded", ready);
    }).catch(() => {
      if (alive) setError("카카오 지도 로딩에 실패했습니다. JavaScript 키, 등록된 웹 도메인 및 네트워크를 확인해 주세요.");
    });
    return () => { alive = false; cancelTiles?.(); observer?.disconnect(); };
  }, [kakaoKey, attempt]);

  useEffect(() => {
    if (!instance || !data) return;
    const {sdk, map} = instance;
    const latlng = (p: Position) => new sdk.LatLng(p[1],p[0]);
    const shapes = paths.map(({edge,a,b}) => {
      const type = lane(edge);
      const shape = new sdk.Polyline({map, path: [latlng(a.position), latlng(b.position)],
        strokeWeight: type === "steps" ? 2 : 1, strokeColor: lanes[type].color,
        strokeOpacity: .76, strokeStyle: type === "unknown" ? "shortdash" : "solid",
        zIndex: type === "steps" ? 3 : type === "walk" ? 2 : 1 });
      const click = (event: {latLng: Coord}) => {
        sdk.event.preventMap();
        if (pin.current) { pin.current([event.latLng.getLng(), event.latLng.getLat()]); return; }
        const p = nearest([a,b], [event.latLng.getLng(), event.latLng.getLat()], 8);
        if (p) onPoint(p); else onEdge(edge);
      };
      sdk.event.addListener(shape,"click",click);
      return {shape,click};
    });
    const click = ({latLng}: {latLng: Coord}) => {
      if (pin.current) { pin.current([latLng.getLng(),latLng.getLat()]); return; }
      const target = nearest(data.points,[latLng.getLng(),latLng.getLat()]);
      if (target) onPoint(target);
    };
    sdk.event.addListener(map,"click",click);
    const buildings = (showBuildings?data.points.filter(p => p.kind === "building"):[]).map(point => {
      const content = document.createElement("button");
      content.className = "building-pin";
      content.textContent = point.name;
      content.type = "button";
      content.onclick = event => { event.stopPropagation(); sdk.event.preventMap(); onPoint(point); };
      return new sdk.CustomOverlay({map, position: latlng(point.position), content, yAnchor: 1});
    });
    return () => {
      sdk.event.removeListener(map,"click",click);
      for (const {shape,click: handler} of shapes) {
        sdk.event.removeListener(shape,"click",handler);
        shape.setMap(null);
      }
      buildings.forEach(marker => marker.setMap(null));
    };
  }, [instance, paths, data, onPoint, onEdge,showBuildings]);

  useEffect(() => {
    if (!instance) return;
    const {sdk,map} = instance;
    const markers = endpoints.flatMap((point,index) => {
      if (!point) return [];
      const content = document.createElement("span");
      content.className = "endpoint-pin " + (index ? "end" : "start");
      content.textContent = index ? "도" : "출";
      content.setAttribute("aria-label", (index ? "목적지 " : "출발지 ") + point.name);
      return [new sdk.CustomOverlay({map, position: new sdk.LatLng(point.position[1],point.position[0]), content, zIndex: 5})];
    });
    return () => markers.forEach(marker => marker.setMap(null));
  }, [endpoints, instance]);

  useEffect(() => {
    if (!instance || !showPublicPoints) return;
    const {sdk,map} = instance;
    const markers = publicAccessibilityPoints.map(point => {
      const content = document.createElement("details");
      content.className = "building-pin";
      content.onclick = event => { event.stopPropagation(); sdk.event.preventMap(); };
      const title = document.createElement("summary");
      title.textContent = point.name + " · " + point.label;
      const info = document.createElement("p");
      info.textContent = point.note + " 자료 기준 " + (point.date ?? "미기록");
      const source = document.createElement("a");
      source.href = point.url;
      source.target = "_blank";
      source.rel = "noreferrer";
      source.textContent = "자료 출처";
      content.append(title,info,source);
      return new sdk.CustomOverlay({position:new sdk.LatLng(point.position[1],point.position[0]),content,zIndex:13});
    });
    const update = () => markers.forEach(marker => marker.setMap(map.getLevel() <= 5 ? map : null));
    update();
    sdk.event.addListener(map,"zoom_changed",update);
    return () => {
      sdk.event.removeListener(map,"zoom_changed",update);
      markers.forEach(marker => marker.setMap(null));
    };
  }, [instance,showPublicPoints]);

  useEffect(() => {
    if (!instance || (!showPublicWalk&&!showPublicCrossings)) return;
    const {sdk,map}=instance;
    const links=showPublicWalk?municipal.walkLinks.map(link=>new sdk.Polyline({
      path:link.geometry.map(([x,y])=>new sdk.LatLng(y,x)),strokeColor:"#526f40",strokeWeight:1,
      strokeOpacity:.68,strokeStyle:"shortdash",zIndex:2,
    })):[];
    const crossings=showPublicCrossings?municipal.crossings.map(point=>{
      const dot=document.createElement("span");
      dot.className="municipal-crossing";
      dot.title=point.kind+" · 기준 "+point.date+" · 양쪽 연석 미확인";
      dot.setAttribute("aria-label",dot.title);
      dot.textContent="횡";
      return new sdk.CustomOverlay({position:new sdk.LatLng(point.position[1],point.position[0]),content:dot,zIndex:8});
    }):[];
    const overlays=[...links,...crossings];
    const refresh=()=>overlays.forEach(overlay=>overlay.setMap(map.getLevel()<=5?map:null));
    refresh();
    sdk.event.addListener(map,"zoom_changed",refresh);
    return ()=>{
      sdk.event.removeListener(map,"zoom_changed",refresh);
      overlays.forEach(overlay=>overlay.setMap(null));
    };
  },[instance,showPublicWalk,showPublicCrossings]);

  useEffect(()=>{
    const position = supportPosition(supportCenter?.position);
    if (!instance || !position || !supportCenter) return;
    const {sdk,map} = instance;
    const coordinate = new sdk.LatLng(position[1],position[0]);
    map.setCenter(coordinate);
    const content = document.createElement("span");
    content.className = "building-pin";
    content.textContent = supportCenter.name+" · 센터 소재지";
    const overlay = new sdk.CustomOverlay({map,position:coordinate,content,zIndex:14});
    return ()=>overlay.setMap(null);
  },[instance,supportCenter]);

  const routeLegs=useMemo(()=>{
    if(!route?.uncertainty)return;
    const byId=new Map(data?.edges.map(edge=>[edge.id,edge]));
    return route.segments.flatMap((segment,index)=>{
      const edge=byId.get(segment.id);
      return edge&&segment.evidence?[{edge,state:segment.evidence.state,positions:[route.positions[index],route.positions[index+1]]}]:[];
    });
  },[route,data]);
  useEffect(() => {
    if (!instance || !route) return;
    const {sdk,map} = instance;
    const shape = new sdk.Polyline({
      map,path:route.positions.map(([x,y])=>new sdk.LatLng(y,x)),
      strokeWeight:7,strokeColor:routeColor(route),strokeOpacity:.98,strokeStyle:"solid",zIndex:10,
    });
    if(routeLegs){
      const layers=routeLegs.map(leg=>{
        const shape=new sdk.Polyline({map,path:leg.positions.map(([x,y])=>new sdk.LatLng(y,x)),strokeWeight:7,
          strokeColor:accessColor(leg.state),strokeStyle:"solid",strokeOpacity:.98,zIndex:11});
        const activate=()=>{sdk.event.preventMap();onEdge(leg.edge);};
        sdk.event.addListener(shape,"click",activate);
        return {shape,activate};
      });
      return ()=>{
        shape.setMap(null);
        layers.forEach(({shape,activate})=>{sdk.event.removeListener(shape,"click",activate);shape.setMap(null);});
      };
    }
    return () => shape.setMap(null);
  }, [instance, route, routeLegs, onEdge]);


  const originPoint=endpoints[0]?.position,destinationPoint=endpoints[1]?.position;
  const reference=useMemo(()=>showReference&&originPoint&&destinationPoint?
    routeReference(originPoint,destinationPoint,diagnostics):undefined,[showReference,originPoint,destinationPoint,diagnostics]);
  const externalFrame = useMemo(()=>{
    if(!externalRoute&&!reference?.sections.length&&!reference?.gaps.length)return;
    const marks=externalRoute?.lastMeter?
      [externalRoute.lastMeter.origin,externalRoute.lastMeter.destination].flatMap((last,index)=>{
        const point=last.entrancePoint??last.representativePoint;
        const connected=index?externalRoute.destinationConnected:externalRoute.originConnected;
        return !connected&&point?[{point,index}]:[];
      }):[];
    const connectors=externalRoute?.lastMeter?[externalRoute.lastMeter.origin,externalRoute.lastMeter.destination]
      .flatMap(last=>last.experimentalConnector?[last.experimentalConnector]:[]):[];
    const gapLabels={crossing:"횡단 양쪽 연석 확인 필요",entrance:"출입구 연결 확인 필요",elevator:"승강기 연결·운행 근거 확인 필요"};
    const internal=(externalRoute?.criticalGaps??[]).flatMap(gap=>gap.kind==="origin"||gap.kind==="destination"?[]:
      [{point:gap.position,label:gapLabels[gap.kind]}]);
    if(externalRoute?.movement?.status==="approach_only"||externalRoute?.movement?.status==="endpoint_unverified"){
      const last=externalRoute.geometry.at(-1);
      if(last&&!externalRoute.destinationConnected)internal.push({point:last,label:"실외 보행 경로 끝점"});
    }
    const positions=[...(externalRoute?.geometry??[...(reference?.sections??[]),...(reference?.gaps??[])].flat()),...marks.map(mark=>mark.point),...internal.map(mark=>mark.point),
      ...(externalAlternatives??[]).flatMap(route=>route.geometry)];
    const bounds=positions.reduce(([w,s,e,n],[x,y])=>
      [Math.min(w,x),Math.min(s,y),Math.max(e,x),Math.max(n,y)],[Infinity,Infinity,-Infinity,-Infinity]);
    const [w,s,e,n]=bounds;
    return {marks,internal,connectors,corners:[[w,s],[e,n]] as Position[],center:[(w+e)/2,(s+n)/2] as Position,zoom:Math.min(1,0.75/Math.max((e-w)*55,(n-s)*88))};
  },[externalRoute,externalAlternatives,reference]);
  useEffect(()=>{
    if(!instance||!externalFrame)return;
    const {sdk,map}=instance;
    const paths=externalRoute?[externalRoute.geometry]:reference?.sections??[];
    const layers:Overlay[]=(externalAlternatives??[]).filter(candidate=>candidate.id!==externalRoute?.id).map(candidate=>new sdk.Polyline({
      map,path:candidate.geometry.map(point=>new sdk.LatLng(...providerMapPoint(point))),
      strokeWeight:4,strokeColor:"#65507c",strokeStyle:"dot",strokeOpacity:.62,zIndex:9}));
    layers.push(...paths.map(geometry=>new sdk.Polyline({map,
      path:geometry.map(point=>new sdk.LatLng(...providerMapPoint(point))),
      strokeWeight:7,strokeColor:externalColor,strokeStyle:"solid",
      strokeOpacity:.95,zIndex:11})));
    for(const {from,to} of externalFrame.connectors)layers.push(new sdk.Polyline({map,
      path:[from,to].map(point=>new sdk.LatLng(...providerMapPoint(point))),
      strokeWeight:5,strokeColor:"#a35c09",strokeStyle:"dash",strokeOpacity:.95,zIndex:12}));
    for(const gap of reference?.gaps??[])layers.push(new sdk.Polyline({map,
      path:gap.map(point=>new sdk.LatLng(...providerMapPoint(point))),
      strokeWeight:5,strokeColor:"#a35c09",strokeStyle:"dash",strokeOpacity:.95,zIndex:12}));
    for(const mark of externalFrame.marks){
      const content=document.createElement("span");
      content.className="endpoint-pin end";
      content.textContent="!";
      content.title=mark.index?"목적지 접속 미확인":"출발지 접속 미확인";
      content.setAttribute("aria-label",content.title);
      layers.push(new sdk.CustomOverlay({map,position:new sdk.LatLng(...providerMapPoint(mark.point)),content,zIndex:12}));
    }
    for(const mark of externalFrame.internal){
      const content=document.createElement("span");
      content.className="endpoint-pin end";
      content.textContent="?";
      content.title=mark.label;
      content.setAttribute("aria-label",mark.label);
      layers.push(new sdk.CustomOverlay({map,position:new sdk.LatLng(...providerMapPoint(mark.point)),content,zIndex:12}));
    }
    const bounds=new sdk.LatLngBounds();
    for(const point of externalFrame.corners)bounds.extend(new sdk.LatLng(...providerMapPoint(point)));
    map.setBounds(bounds,64,40,64,40);
    return ()=>layers.forEach(layer=>layer.setMap(null));
  },[instance,externalRoute,externalFrame,externalAlternatives,reference]);

  // Surveyed stretches (through buildings etc.) are drawn on top in their own colour with numbered steps.
  const surveyGuide = externalRoute?.survey;
  useEffect(()=>{
    if(!instance||!surveyGuide)return;
    const {sdk,map}=instance;
    const lines:Overlay[]=surveyGuide.sections.map(section=>new sdk.Polyline({map,
      path:section.geometry.map(point=>new sdk.LatLng(...providerMapPoint(point))),
      strokeWeight:8,strokeColor:surveyColor,strokeStyle:section.verified?"solid":"shortdash",strokeOpacity:1,zIndex:13}));
    // One popup at a time, opened by a numbered pin.
    let popup:{id:string;overlay:Overlay}|undefined;
    const close=()=>{popup?.overlay.setMap(null);popup=undefined;};
    const open=(step:(typeof surveyGuide.steps)[number],index:number)=>{
      const same=popup?.id===step.id;
      close();
      if(same)return;
      popup={id:step.id,overlay:new sdk.CustomOverlay({map,position:new sdk.LatLng(...providerMapPoint(step.position)),
        content:surveyPopup(step,index+1,close),zIndex:30,yAnchor:1.1})};
    };
    const pins=surveyGuide.steps.map((step,index)=>{
      const content=document.createElement("button");
      content.type="button";content.textContent=String(index+1);
      content.title=step.title;content.setAttribute("aria-label",index+1+"번 안내: "+step.title);
      content.style.cssText="width:24px;height:24px;border-radius:50%;border:2px solid #fff;background:"+surveyColor+
        ";color:#fff;font-weight:700;font-size:12px;cursor:pointer;box-shadow:0 0 4px #000";
      content.onclick=event=>{event.stopPropagation();sdk.event.preventMap();open(step,index);};
      // Steps at the same spot (an elevator) are spread so every number stays readable.
      return new sdk.CustomOverlay({map,position:new sdk.LatLng(...providerMapPoint(step.position)),content,zIndex:16+index,
        xAnchor:0.5-(surveyGuide.steps.slice(0,index).filter(other=>other.position.join()===step.position.join()).length),yAnchor:0.5});
    });
    return ()=>{close();[...lines,...pins].forEach(layer=>layer.setMap(null));};
  },[instance,surveyGuide]);

  const supportMapPoint = supportPosition(supportCenter?.position);
  const [cx,cy] = project(supportMapPoint??externalFrame?.center??center);
  const displayZoom = externalFrame ? zoom*externalFrame.zoom : zoom;
  const view = [cx-500/displayZoom,cy-390/displayZoom,1000/displayZoom,780/displayZoom].join(" ");
  const mapError = kakaoKey ? error : "카카오 지도 JavaScript 키가 설정되지 않았습니다.";
  const sorted = useMemo(() => [...paths].sort((a,b) => laneOrder[lane(a.edge)] - laneOrder[lane(b.edge)]), [paths]);
  const changeZoom = (increment: number) => {
    if (instance) instance.map.setLevel(Math.max(1,Math.min(10,instance.map.getLevel()-increment)));
    else setZoom(value => Math.max(.65, Math.min(4, value * (increment > 0 ? 1.32 : 1/1.32))));
  };
  const reset = () => {
    onClearSupport();
    if (instance) {
      instance.map.setCenter(new instance.sdk.LatLng(CENTER[1],CENTER[0]));
      instance.map.setLevel(4);
    } else { setCenter(CENTER);setZoom(1); }
  };

  return <>
    {!instance && <svg className="fallback-map" viewBox={view} preserveAspectRatio="xMidYMid slice" aria-label="로컬 보행 네트워크 지도"
      onClick={event => {
        if (!data) return;
        const svg = event.currentTarget, matrix = svg.getScreenCTM();
        if (!matrix) return;
        const p = new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
        if (pin.current) { pin.current(unproject(p.x,p.y)); return; }
        const target = nearest(data.points,unproject(p.x,p.y),16);
        if (target) onPoint(target);
      }}>
      {sorted.map(({edge,a,b}) => {
        const [x1,y1] = project(a.position), [x2,y2] = project(b.position), type=lane(edge);
        return <line key={edge.id} data-edge-id={edge.id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={lanes[type].color}
          strokeWidth={type==="steps"?2:1} strokeDasharray={type==="unknown"?"4 3":undefined}
          strokeOpacity={type==="unknown"?.76:.95} strokeLinecap="round" vectorEffect="non-scaling-stroke"
          onClick={event => {
            event.stopPropagation();
            const matrix = event.currentTarget.ownerSVGElement?.getScreenCTM();
            const p = matrix && new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
            if (p && pin.current) { pin.current(unproject(p.x,p.y)); return; }
            const node = p && nearest([a,b],unproject(p.x,p.y),6);
            if (node) onPoint(node); else onEdge(edge);
          }} />;
      })}
      {route&&<polyline aria-label="계산한 경로" points={route.positions.map(p=>project(p).join(",")).join(" ")}
        fill="none" stroke={routeColor(route)} strokeWidth={7}
        strokeLinejoin="round" vectorEffect="non-scaling-stroke" pointerEvents="none"/>}
      {routeLegs?.map(({edge,state,positions},index)=><polyline key={edge.id+":"+index}
        aria-label={state==="unknown"?"접근성 미확인 경로 구간":"명시 가능 경로 구간"}
        points={positions.map(p=>project(p).join(",")).join(" ")} fill="none" stroke={accessColor(state)} strokeWidth={7}
        vectorEffect="non-scaling-stroke" pointerEvents="stroke"
        onClick={event=>{event.stopPropagation();onEdge(edge);}}/>)}
      {externalRoute&&<g aria-label={externalRoute.source==="phase55"?"신촌 로컬 보행 후보":"외부 보행 경로 후보"}>
        {externalAlternatives?.filter(candidate=>candidate.id!==externalRoute.id).map(candidate=>
          <polyline key={candidate.id} aria-label="다른 보행 후보"
            points={candidate.geometry.map(p=>project(p).join(",")).join(" ")} fill="none" stroke="#65507c"
            strokeWidth={4} strokeOpacity={.65} strokeDasharray="2 6" vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
        <polyline aria-label="추천 경로" points={externalRoute.geometry.map(p=>project(p).join(",")).join(" ")}
          fill="none" stroke={externalColor} strokeWidth={7} strokeLinejoin="round"
          vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        {externalFrame?.connectors.map(({from,to},i)=><polyline key={i} aria-label="현장 연결 미확인"
          points={[from,to].map(p=>project(p).join(",")).join(" ")} fill="none" stroke="#a35c09"
          strokeWidth={5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
        {externalFrame?.marks.map(mark=>{
          const [x,y]=project(mark.point);
          return <g key={mark.index} pointerEvents="none" className="svg-end" aria-label={mark.index?"목적지 접속 미확인":"출발지 접속 미확인"}>
            <circle cx={x} cy={y} r={10}/><text x={x} y={y+4} textAnchor="middle">!</text>
          </g>;
        })}
        {externalFrame?.internal.map((mark,i)=>{
          const [x,y]=project(mark.point);
          return <g key={i} pointerEvents="none" className="svg-end" aria-label={mark.label}>
            <title>{mark.label}</title><circle cx={x} cy={y} r={8}/><text x={x} y={y+4} textAnchor="middle">?</text>
          </g>;
        })}
      </g>}
      {surveyGuide&&<g aria-label="현장 조사 구간">
        {surveyGuide.sections.map((section,i)=><polyline key={i} points={section.geometry.map(p=>project(p).join(",")).join(" ")}
          fill="none" stroke={surveyColor} strokeWidth={8} strokeDasharray={section.verified?undefined:"5 4"}
          vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
        {surveyGuide.steps.map((step,i)=>{
          const [x,y]=project(step.position);
          return <g key={step.id} onClick={event=>{event.stopPropagation();showSurveyStep(step.id);}} style={{cursor:"pointer"}}>
            <title>{step.title}</title><circle cx={x} cy={y} r={7} fill={surveyColor} stroke="#fff"/>
            <text x={x} y={y+3} textAnchor="middle" fill="#fff" fontSize={9}>{i+1}</text>
          </g>;
        })}
      </g>}
      {reference&&<g aria-label="연결 참고도">
        {reference.sections.map((points,i)=><polyline key={i} aria-label="계산된 일부 보행 구간"
          points={points.map(p=>project(p).join(",")).join(" ")} fill="none" stroke={externalColor}
          strokeWidth={7} vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
        {reference.gaps.map((points,i)=><polyline key={i} aria-label="통행 미확인 연결"
          points={points.map(p=>project(p).join(",")).join(" ")} fill="none" stroke="#a35c09"
          strokeWidth={5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" pointerEvents="none"/>)}
      </g>}
      <g pointerEvents="none" className="campus-label">
        <circle cx="500" cy="390" r="5" />
        <text x="512" y="386">연세대학교</text><text x="512" y="404" className="campus-label-sub">신촌캠퍼스</text>
      </g>
      {searchPins.map(place=>{
        const [x,y]=project(place.position);
        return <g key={place.id} className="svg-building" role="button" tabIndex={0} aria-label={place.name+" 검색 결과"}
          onClick={event=>{event.stopPropagation();onSearchPin(place);}}
          onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onSearchPin(place);}}}>
          <circle cx={x} cy={y} r={7}/><title>{place.name}</title>
        </g>;
      })}
      {showBuildings&&data?.points.filter(p=>p.kind==="building").map(point => {
        const [x,y] = project(point.position);
        return <g key={point.id} role="button" tabIndex={0} aria-label={point.name} className="svg-building"
          onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();onPoint(point);}}}
          onClick={event=>{event.stopPropagation();onPoint(point);}}>
          <circle cx={x} cy={y} r={6}/><text x={x+9} y={y-6}>{point.name}</text>
        </g>;
      })}
      {showPublicPoints && zoom >= 1 && publicAccessibilityPoints.map(point => {
        const [x,y] = project(point.position);
        const label = point.name + " · " + point.label;
        return <a key={point.id} href={point.url} target="_blank" rel="noreferrer" className="svg-building"
          aria-label={label+" · "+point.note} onClick={event=>event.stopPropagation()}>
          <title>{label} · {point.note}</title>
          <circle cx={x} cy={y} r={6}/><text x={x+9} y={y-6}>{label}</text>
        </a>;
      })}
      {showPublicWalk&&zoom>=1&&<g aria-label="공공 보행망 후보" pointerEvents="none">
        {municipal.walkLinks.map(link=><polyline key={link.id}
          points={link.geometry.map(([x,y])=>project([x,y]).join(",")).join(" ")} fill="none" stroke="#526f40"
          strokeWidth={1} strokeDasharray="4 4" vectorEffect="non-scaling-stroke"/>)}
      </g>}
      {showPublicCrossings&&zoom>=1&&<g aria-label="공공 횡단보도" pointerEvents="none">
        {municipal.crossings.map(point=>{
          const [x,y]=project([point.position[0],point.position[1]]);
          return <circle key={point.id} cx={x} cy={y} r={4} fill="#a44f0d">
            <title>{point.kind} · {point.date} · 양쪽 연석 미확인</title>
          </circle>;
        })}
      </g>}
      {supportMapPoint&&supportCenter&&(()=>{
        const [x,y] = project(supportMapPoint);
        return <g className="svg-building" aria-label={supportCenter.name+" · 센터 소재지"} pointerEvents="none">
          <circle cx={x} cy={y} r={8}/><text x={x+10} y={y-8}>{supportCenter.name} · 센터 소재지</text>
        </g>;
      })()}
      {endpoints.map((point,index) => {
        if (!point) return null;
        const [x,y] = project(point.position);
        return <g key={index} pointerEvents="none" className={index?"svg-end":"svg-start"}>
          <circle cx={x} cy={y} r={10}/><text x={x} y={y+4} textAnchor="middle">{index?"도":"출"}</text>
        </g>;
      })}
    </svg>}
    <div ref={container} className={"kakao-map " + (instance ? "map-ready" : "")} aria-label="카카오 캠퍼스 지도" />
    {!instance && <div className="basemap-status" role={mapError ? "status" : undefined}>
      <strong>{mapError ? "로컬 보행 지도" : "카카오 지도 연결 중"}</strong>
      {mapError && <><span>{mapError}</span>{kakaoKey && <button onClick={()=>{setError("");setAttempt(i=>i+1);}}>다시 시도</button>}</>}
    </div>}
    <div className="map-tools" aria-label="지도 조작">
      <button type="button" aria-label="캠퍼스 중심으로 이동" title="캠퍼스 중심" onClick={reset}><LocateFixed size={19}/></button>
      <button type="button" aria-label="지도 확대" title="확대" onClick={()=>changeZoom(1)}><Plus size={19}/></button>
      <button type="button" aria-label="지도 축소" title="축소" onClick={()=>changeZoom(-1)}><Minus size={19}/></button>
    </div>
  </>;
}
