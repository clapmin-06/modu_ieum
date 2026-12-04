"use client";

// Lets the developer say which outdoor walking node an entrance leads to. Nothing is linked automatically.
import { useEffect, useRef, useState } from "react";
import type { LinkLine, LinkPoint } from "../link-points.ts";
import { loadSDK, type KakaoMap, type SDK } from "./map-picker";

type Nearby = { points: LinkPoint[]; lines: LinkLine[] };
type Position = { latitude: number; longitude: number };

function LinkMap({ kakaoKey, door, nearby, selected, onSelect }: {
  kakaoKey: string; door: Position; nearby: Nearby; selected: string; onSelect(id: string): void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<{ sdk: SDK; map: KakaoMap } | null>(null);
  const [failed, setFailed] = useState(false);
  const start = useRef(door);

  useEffect(() => {
    if (!kakaoKey) return;
    let active = true;
    loadSDK(kakaoKey).then(sdk => {
      if (!active || !element.current) return;
      setInstance({ sdk, map: new sdk.Map(element.current, { center: new sdk.LatLng(start.current.latitude, start.current.longitude), level: 1 }) });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [kakaoKey]);

  const { latitude, longitude } = door;
  useEffect(() => {
    instance?.map.setCenter(new instance.sdk.LatLng(latitude, longitude));
  }, [instance, latitude, longitude]);

  useEffect(() => {
    if (!instance) return;
    const { sdk, map } = instance;
    const at = ([lng, lat]: [number, number]) => new sdk.LatLng(lat, lng);
    const lines = nearby.lines.map(line => new sdk.Polyline({
      map, path: line.positions.map(at), strokeWeight: 4, strokeOpacity: 0.85,
      strokeColor: !line.connected ? "#777777" : line.steps ? "#d9730d" : "#1565c0", strokeStyle: line.steps ? "shortdash" : "solid",
    }));
    const marker = (position: LinkPoint["position"], content: HTMLElement, zIndex: number) =>
      new sdk.CustomOverlay({ map, position: at(position), content, zIndex });
    const dots = nearby.points.map((point, index) => {
      const chosen = point.id === selected;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = String(index + 1);
      button.title = index + 1 + "번 · " + (point.connected ? "" : "끊긴 점 · ") + point.meters.toFixed(1) + "m · OSM " + point.id;
      button.setAttribute("aria-pressed", String(chosen));
      button.style.cssText = "width:22px;height:22px;padding:0;border-radius:50%;font:bold 11px sans-serif;color:#fff;border:2px solid #fff;box-shadow:0 0 3px #000;" +
        "background:" + (chosen ? "#1b8a3a" : point.connected ? "#1565c0" : "#777777") + ";cursor:pointer";
      button.addEventListener("click", () => { sdk.event.preventMap(); onSelect(point.id); });
      return marker(point.position, button, chosen ? 4 : 2);
    });
    const label = document.createElement("span");
    label.textContent = "문";
    label.style.cssText = "display:block;background:#d62828;color:#fff;border:2px solid #fff;border-radius:6px;padding:0 4px;font:bold 11px sans-serif;pointer-events:none";
    const doorMarker = marker([longitude, latitude], label, 5);
    return () => [...lines, ...dots, doorMarker].forEach(overlay => overlay.setMap(null));
  }, [instance, nearby, selected, latitude, longitude, onSelect]);

  if (!kakaoKey || failed) return <small role="alert">지도를 표시할 수 없습니다. 아래 목록에서 골라 주세요.</small>;
  return <div ref={element} aria-label="바깥 길 연결점 선택 지도" style={{ width: "100%", height: 380, border: "1px solid #c9ced6", borderRadius: 8 }} />;
}

export default function OutdoorLink({ position, initial, kakaoKey, onUsePosition }: {
  position: Position | null; initial: string; kakaoKey: string; onUsePosition(latitude: number, longitude: number): void;
}) {
  const [loaded, setLoaded] = useState<{ key: string; data: Nearby | null } | null>(null);
  const [selected, setSelected] = useState(initial);
  const key = position ? "lat=" + position.latitude + "&lng=" + position.longitude : "";
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    fetch("/api/admin/link-points?" + key, { signal: controller.signal })
      .then(async res => (res.ok ? ((await res.json()) as Nearby) : null))
      .then(data => setLoaded({ key, data }))
      .catch(() => { if (!controller.signal.aborted) setLoaded({ key, data: null }); });
    return () => controller.abort();
  }, [key]);
  const current = loaded?.key === key ? loaded : null;
  const nearby = current?.data ?? null;
  const chosen = nearby?.points.find(p => p.id === selected);
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <span>바깥 길 연결점(건물 출입구는 꼭 고르세요)</span>
      {position && nearby && <>
        <small>빨간 &quot;문&quot;이 이 출입구입니다. <strong>파란 번호</strong>를 누르면 선택되고 초록색이 됩니다. 파란 선은 보행로, 주황 점선은 계단, 회색 번호는 다른 길과 끊긴 점입니다.</small>
        <LinkMap kakaoKey={kakaoKey} door={position} nearby={nearby} selected={selected} onSelect={setSelected} />
      </>}
      <select name="osm_node_id" aria-label="바깥 길 연결점" value={selected} onChange={e => setSelected(e.target.value)}>
        <option value="">연결 안 함(실내 지점)</option>
        {selected && !chosen && <option value={selected}>현재 값: OSM {selected}</option>}
        {nearby?.points.map((p, i) => <option key={p.id} value={p.id}>{i + 1}번 · {p.meters.toFixed(1)}m{p.connected ? "" : " · 끊긴 점"} (OSM {p.id})</option>)}
      </select>
      {selected && nearby && !chosen?.connected && <small role="alert" style={{ color: "#a02020" }}>
        {chosen ? "선택한 점은 다른 길과 끊겨 있습니다. 여기서 큰 길까지의 구간도 조사해 등록해야 길찾기에 쓰입니다."
          : "선택한 점이 주변 60m의 보행망에 없습니다."}</small>}
      {chosen && <button type="button" style={{ justifySelf: "start" }} onClick={() => onUsePosition(chosen.position[1], chosen.position[0])}>
        이 점의 좌표를 노드 좌표로 쓰기 (지도에 없는 도로를 조사할 때)</button>}
      <small>{!position ? "먼저 지도에서 위치를 고르세요." : !current ? "주변 길을 불러오는 중…" : !nearby ? "주변 길을 불러오지 못했습니다."
        : nearby.points.length ? "출입문에서 계단이나 벽 없이 이어지는 점을 고르세요. 가장 가깝다고 맞는 것은 아닙니다."
        : "60m 안에 바깥 보행망 점이 없습니다."}</small>
    </div>
  );
}
