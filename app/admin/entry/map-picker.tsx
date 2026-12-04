"use client";

// Small Kakao map for choosing a node position by clicking. Kept separate from the route map on purpose.
// If the map cannot load, the coordinate text field still works.
import { useEffect, useRef, useState } from "react";
import { formatCoordinates } from "../entry-validation.ts";

export type MapPoint = { id: number; latitude: number; longitude: number; label: string };
type Coord = { getLat(): number; getLng(): number };
export type KakaoMap = { setCenter(point: Coord): void; relayout(): void };
type Overlay = { setMap(map: KakaoMap | null): void };
type Listener = (event: { latLng: Coord }) => void;
export type SDK = {
  load(callback: () => void): void;
  LatLng: new (lat: number, lng: number) => Coord;
  Map: new (element: HTMLElement, options: { center: Coord; level: number }) => KakaoMap;
  Polyline: new (options: Record<string, unknown>) => Overlay;
  CustomOverlay: new (options: Record<string, unknown>) => Overlay;
  event: { addListener(target: KakaoMap, name: string, callback: Listener): void; removeListener(target: KakaoMap, name: string, callback: Listener): void; preventMap(): void };
};
type KakaoWindow = Window & { kakao?: { maps: SDK } };

const CAMPUS = { latitude: 37.5658, longitude: 126.9386 };
let sdkPromise: Promise<SDK> | undefined;

export function loadSDK(key: string) {
  return (sdkPromise ??= new Promise<SDK>((resolve, reject) => {
    const ready = () => {
      const maps = (window as KakaoWindow).kakao?.maps;
      if (!maps?.load) return reject(new Error("sdk"));
      maps.load(() => resolve(maps));
    };
    if ((window as KakaoWindow).kakao?.maps) return ready();
    const script = document.createElement("script");
    const url = new URL("https://dapi.kakao.com/v2/maps/sdk.js");
    url.search = new URLSearchParams({ appkey: key, autoload: "false" }).toString();
    script.src = url.href;
    script.async = true;
    script.onload = ready;
    script.onerror = () => { script.remove(); reject(new Error("sdk")); };
    document.head.append(script);
  }).catch(error => { sdkPromise = undefined; throw error; }));
}

export default function MapPicker({ kakaoKey, selected, points, onPick }: {
  kakaoKey: string;
  selected: { latitude: number; longitude: number } | null;
  points: MapPoint[];
  onPick(coordinates: string): void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<{ sdk: SDK; map: KakaoMap } | null>(null);
  const [failed, setFailed] = useState(false);
  const pick = useRef(onPick);
  useEffect(() => { pick.current = onPick; }, [onPick]);
  const start = useRef(selected ?? points[0] ?? CAMPUS);

  useEffect(() => {
    if (!kakaoKey) return;
    let active = true;
    let cleanup = () => {};
    loadSDK(kakaoKey).then(sdk => {
      if (!active || !element.current) return;
      const map = new sdk.Map(element.current, { center: new sdk.LatLng(start.current.latitude, start.current.longitude), level: 2 });
      const click: Listener = event => pick.current(formatCoordinates(event.latLng.getLat(), event.latLng.getLng()));
      sdk.event.addListener(map, "click", click);
      cleanup = () => sdk.event.removeListener(map, "click", click);
      setInstance({ sdk, map });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; cleanup(); };
  }, [kakaoKey]);

  // Move to the site's first node when the user switches to another site.
  const firstId = points[0]?.id;
  const first = useRef(points[0]);
  useEffect(() => { first.current = points[0]; }, [points]);
  useEffect(() => {
    if (instance && first.current) instance.map.setCenter(new instance.sdk.LatLng(first.current.latitude, first.current.longitude));
  }, [instance, firstId]);

  // Existing nodes of this site: clicking one copies its position.
  useEffect(() => {
    if (!instance) return;
    const { sdk, map } = instance;
    const overlays = points.map(point => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "#" + point.id;
      button.title = point.label + " (누르면 같은 좌표를 씁니다)";
      button.style.cssText = "background:#fff;border:2px solid #5143b3;border-radius:10px;padding:0 5px;font-size:11px;cursor:pointer";
      button.addEventListener("click", () => {
        sdk.event.preventMap();
        pick.current(formatCoordinates(point.latitude, point.longitude));
      });
      return new sdk.CustomOverlay({ map, position: new sdk.LatLng(point.latitude, point.longitude), content: button, zIndex: 2 });
    });
    return () => overlays.forEach(overlay => overlay.setMap(null));
  }, [instance, points]);

  // The position chosen for the new node.
  const latitude = selected?.latitude, longitude = selected?.longitude;
  useEffect(() => {
    if (!instance || latitude === undefined || longitude === undefined) return;
    const dot = document.createElement("span");
    dot.setAttribute("aria-label", "선택한 위치");
    dot.style.cssText = "display:block;width:16px;height:16px;border-radius:50%;background:#d62828;border:3px solid #fff;box-shadow:0 0 4px #000;pointer-events:none";
    const overlay = new instance.sdk.CustomOverlay({ map: instance.map, position: new instance.sdk.LatLng(latitude, longitude), content: dot, zIndex: 3 });
    return () => overlay.setMap(null);
  }, [instance, latitude, longitude]);

  const problem = !kakaoKey ? "카카오 지도 JavaScript 키가 없어 지도를 표시할 수 없습니다. 좌표를 직접 입력해 주세요."
    : failed ? "지도를 불러오지 못했습니다. 주소창이 http://localhost:3000 인지 확인하거나(127.0.0.1은 카카오에 등록되지 않았을 수 있습니다), 좌표를 직접 입력해 주세요." : "";
  return (
    <div>
      <p style={{ margin: "0 0 4px" }}>지도를 <strong>클릭</strong>하면 좌표가 채워집니다. 빨간 점이 선택한 위치이고, #번호는 이미 있는 노드입니다.</p>
      {problem ? <p role="alert" style={{ color: "#a02020" }}>{problem}</p>
        : <div ref={element} aria-label="노드 위치 선택 지도" style={{ width: "100%", height: 360, border: "1px solid #c9ced6", borderRadius: 8 }} />}
    </div>
  );
}
