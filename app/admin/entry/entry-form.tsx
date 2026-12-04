"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import { formatCoordinates, parseCoordinates } from "../entry-validation.ts";
import { photoAccept, uploadPhotos } from "../photo-upload";
import MapPicker from "./map-picker";
import OutdoorLink from "./outdoor-link";
import type { SurveyIndex } from "../survey-db.ts";

type Entry = "site" | "node" | "edge";
const entries: Record<Entry, string> = { site: "조사 장소(건물)", node: "노드(점: 출입구·승강기 앞 등)", edge: "구간(선: 복도·승강기 등)" };
const idKey: Record<Entry, string> = { site: "site_id", node: "node_id", edge: "edge_id" };
const box = { display: "grid", gap: 14 } as const;
const row = { display: "grid", gap: 4 } as const;
const nowLocal = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const dateHint = "현장에서 직접 확인한 날짜와 시간입니다. 나중에 이 정보가 얼마나 오래됐는지 볼 때 쓰입니다. (요청한 시각은 자동으로 기록됩니다.)";
const triOptions = <><option value="">모름(비워 둠)</option><option value="true">예</option><option value="false">아니오</option></>;

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label style={row}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** Memo and photos, shared by sites, nodes and edges. They are what the approver sees as evidence. */
function Evidence({ memoName, memo, withPhotos }: { memoName: "description" | "note"; memo?: string; withPhotos: boolean }) {
  return <>
    <Field label="메모(선택)" hint="확인한 내용, 특이사항, 근거를 자유롭게 적어 주세요."><textarea name={memoName} maxLength={500} rows={3} defaultValue={memo} /></Field>
    {withPhotos && <Field label="사진(선택, 최대 5장)" hint="승인하는 사람이 근거로 봅니다. 위치 정보는 올릴 때 자동으로 지워집니다. 얼굴이나 차량 번호판이 나오지 않게 찍어 주세요.">
      <input name="photos" type="file" accept={photoAccept} multiple />
    </Field>}
  </>;
}

export type Editing = { entry: Entry; id: number; row: Record<string, unknown>; elevator: Record<string, unknown> | null };

/** Stored values as the strings the form fields expect. */
function initialValues(editing?: Editing) {
  const values: Record<string, string> = {};
  if (!editing) return values;
  for (const [key, value] of Object.entries({ ...editing.row, ...editing.elevator }))
    values[key] = value === null || value === undefined ? "" : Array.isArray(value) ? value.join(", ") : String(value);
  if (values.one_way === "false") values.one_way = "";
  if (values.observed_at) {
    const d = new Date(values.observed_at);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    values.observed_at = d.toISOString().slice(0, 16);
  }
  return values;
}

function readCoordinates(text: string) {
  try {
    return parseCoordinates(text);
  } catch {
    return null; // still being typed
  }
}

export default function EntryForm({ index, kakaoKey, editing }: { index: SurveyIndex; kakaoKey: string; editing?: Editing }) {
  const router = useRouter();
  const saved = useMemo(() => initialValues(editing), [editing]);
  const value = (name: string, fallback = "") => (editing ? saved[name] ?? "" : fallback);
  const [entry, setEntry] = useState<Entry>(editing?.entry ?? "site");
  const [siteId, setSiteId] = useState(editing ? saved.site_id ?? "" : index.sites[0] ? String(index.sites[0].site_id) : "");
  const [edgeKind, setEdgeKind] = useState(editing?.entry === "edge" ? saved.kind : "corridor");
  const [coordinates, setCoordinates] = useState(editing?.entry === "node" ? formatCoordinates(Number(saved.latitude), Number(saved.longitude)) : "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const nodes = useMemo(() => index.nodes.filter(n => String(n.site_id) === siteId), [index, siteId]);
  const nodeLabel = (n: SurveyIndex["nodes"][number]) => `#${n.node_id} ${n.name ?? n.kind} · ${n.level}층${n.verification_status === "rejected" ? " (반려됨)" : ""}`;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage(null);
    const fields = new FormData(form);
    const photos = fields.getAll("photos").filter((file): file is File => file instanceof File && file.size > 0);
    fields.delete("photos");
    const body = { entry, ...Object.fromEntries(fields), ...(editing ? { id: editing.id } : {}) };
    const res = await fetch(editing ? "/api/admin/update" : "/api/admin/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { error?: string; row?: Record<string, unknown> } | null;
    if (!res.ok) {
      setBusy(false);
      return setMessage({ ok: false, text: data?.error ?? "저장하지 못했습니다." });
    }
    if (editing) {
      router.push("/admin");
      router.refresh();
      return;
    }
    let text = `${entries[entry]}을(를) 승인 대기로 저장했습니다. 승인 화면에서 확인하세요.`;
    let ok = true;
    const createdId = Number(data?.row?.[idKey[entry]]);
    if (photos.length && Number.isSafeInteger(createdId)) {
      const upload = await uploadPhotos(entry, createdId, photos);
      text += " " + upload.text + (upload.ok ? "" : " (승인 화면에서 '사진 추가'로 다시 올릴 수 있습니다.)");
      ok = upload.ok;
    }
    setBusy(false);
    setMessage({ ok, text });
    form.reset();
    setCoordinates("");
    router.refresh();
  }

  const mapPoints = useMemo(() => nodes.filter(n => n.verification_status !== "rejected" && !(editing?.entry === "node" && n.node_id === editing.id))
    .map(n => ({ id: n.node_id, latitude: n.latitude, longitude: n.longitude, label: nodeLabel(n) })), [nodes, editing]);
  const siteSelect = (
    <Field label="조사 장소">
      <select name={editing ? undefined : "site_id"} required disabled={!!editing} value={siteId} onChange={e => setSiteId(e.target.value)}>
        {index.sites.map(s => <option key={s.site_id} value={s.site_id}>#{s.site_id} {s.name}{s.verification_status === "rejected" ? " (반려됨)" : ""}</option>)}
      </select>
      {editing && <input type="hidden" name="site_id" value={siteId} />}
    </Field>
  );
  const nodeSelect = (name: string, label: string) => (
    <Field label={label}><select name={name} required defaultValue={value(name)}><option value="" disabled>선택</option>{nodes.map(n => <option key={n.node_id} value={n.node_id}>{nodeLabel(n)}</option>)}</select></Field>
  );
  const needsSite = entry !== "site";

  return (
    <div>
      {!editing && <Field label="무엇을 입력할까요?">
        <select value={entry} onChange={e => { setEntry(e.target.value as Entry); setMessage(null); }}>
          {(Object.keys(entries) as Entry[]).map(key => <option key={key} value={key}>{entries[key]}</option>)}
        </select>
      </Field>}
      {needsSite && index.sites.length === 0 && <p role="alert">먼저 조사 장소를 하나 입력해 주세요.</p>}
      {(!needsSite || index.sites.length > 0) && (
        <form key={entry} onSubmit={submit} style={{ ...box, marginTop: 16 }}>
          <h2>{entries[entry]}</h2>
          {entry === "site" && <>
            <Field label="건물 이름" hint="조사할 건물 하나의 이름입니다. 이미 있는 건물이면 새로 만들지 마세요."><input name="name" required maxLength={80} placeholder="예: 경영관" defaultValue={value("name")} /></Field>
            <Evidence memoName="description" memo={value("description")} withPhotos={!editing} />
          </>}
          {entry === "node" && <>
            {siteSelect}
            <Field label="어떤 점인가요?"><select name="kind" defaultValue={value("kind", "entrance")}>
              <option value="entrance">출입구</option><option value="junction">교차점·길 위의 점</option><option value="door">문</option>
              <option value="elevator_landing">승강기 승강장</option><option value="stairs_end">계단 끝</option><option value="ramp_end">경사로 끝</option></select></Field>
            <Field label="이름(선택)" hint="예: 정문, 후문, 승강기 앞"><input name="name" maxLength={80} defaultValue={value("name")} /></Field>
            <MapPicker kakaoKey={kakaoKey} selected={readCoordinates(coordinates)} points={mapPoints} onPick={setCoordinates} />
            <Field label="기존 노드와 같은 위치 쓰기(선택)" hint="층만 다른 승강장처럼 위치가 같은 점에 편합니다.">
              <select value="" onChange={e => {
                const source = mapPoints.find(point => String(point.id) === e.target.value);
                if (source) setCoordinates(formatCoordinates(source.latitude, source.longitude));
              }}>
                <option value="">노드를 고르면 좌표를 복사합니다</option>
                {mapPoints.map(point => <option key={point.id} value={point.id}>{point.label}</option>)}
              </select>
            </Field>
            <Field label="좌표(위도, 경도)" hint="지도를 클릭하면 자동으로 채워집니다. 직접 붙여넣어도 됩니다.">
              <input name="coordinates" required placeholder="37.5649, 126.9388" value={coordinates} onChange={e => setCoordinates(e.target.value)} />
            </Field>
            <Field label="층" hint="지하 1층은 -1, 1층은 1"><input name="level" required placeholder="1" inputMode="numeric" defaultValue={value("level")} /></Field>
            <OutdoorLink position={readCoordinates(coordinates)} initial={value("osm_node_id")} kakaoKey={kakaoKey}
              onUsePosition={(latitude, longitude) => setCoordinates(formatCoordinates(latitude, longitude))} />
            <Field label="운영시간(선택)" hint="OSM 형식. 예: Mo-Fr 07:00-22:00"><input name="opening_hours" maxLength={100} defaultValue={value("opening_hours")} /></Field>
            <Field label="출입 정책"><select name="access_policy" defaultValue={value("access_policy", "unknown")}>
              <option value="unknown">모름</option><option value="public">누구나 출입</option><option value="customers">이용객만</option>
              <option value="permit_required">출입증 필요</option><option value="staff_only">직원 전용</option><option value="closed">폐쇄</option></select></Field>
            <Field label="휠체어 통행 가능" hint="이 지점(출입구, 문 등)을 휠체어로 지날 수 있는지. 직접 확인하지 않았으면 모름으로 두세요."><select name="wheelchair_passable" defaultValue={value("wheelchair_passable")}>{triOptions}</select></Field>
            <Field label="조사(확인)한 일시" hint={dateHint}><input name="observed_at" type="datetime-local" required={!editing} defaultValue={value("observed_at", nowLocal())} /></Field>
            <Evidence memoName="note" memo={value("note")} withPhotos={!editing} />
          </>}
          {entry === "edge" && <>
            {siteSelect}
            {nodeSelect("from_node_id", "시작 점(노드)")}
            {nodeSelect("to_node_id", "끝 점(노드)")}
            <Field label="어떤 길인가요?"><select name="kind" value={edgeKind} onChange={e => setEdgeKind(e.target.value)}>
              {[["corridor", "복도"], ["door", "문"], ["elevator", "승강기"], ["ramp", "경사로"], ["steps", "계단"], ["connector", "바깥 길(외부 연결)"]]
                .filter(([key]) => !editing || (key === "elevator") === (saved.kind === "elevator"))
                .map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
            {edgeKind !== "elevator" && <Field label="거리(m, 선택)" hint="비워 두면 두 노드 좌표로 계산합니다"><input name="distance_m" defaultValue={value("distance_m")} inputMode="decimal" /></Field>}
            <Field label="휠체어 통행 가능"><select name="wheelchair_passable" defaultValue={value("wheelchair_passable")}>{triOptions}</select></Field>
            <Field label="폭(m, 선택)" hint="직접 잰 값만. 모르면 비워 두세요."><input name="width_m" defaultValue={value("width_m")} inputMode="decimal" /></Field>
            <Field label="문턱·단차 높이(m, 선택)" hint="없으면 0, 모르면 비워 두세요."><input name="threshold_height_m" defaultValue={value("threshold_height_m")} inputMode="decimal" /></Field>
            <Field label="경사(%, 선택)"><input name="slope_percent" defaultValue={value("slope_percent")} inputMode="decimal" /></Field>
            <Field label="계단 수(선택)" hint="계단이 없으면 0, 모르면 비워 두세요."><input name="step_count" defaultValue={value("step_count")} inputMode="numeric" /></Field>
            <Field label="바닥 재질(선택)"><input name="surface" defaultValue={value("surface")} maxLength={40} /></Field>
            <Field label="단방향(시작 → 끝만 통행)"><select name="one_way" defaultValue={value("one_way")}><option value="">아니오</option><option value="true">예</option></select></Field>
            <Field label="조사(확인)한 일시" hint={dateHint}><input name="observed_at" type="datetime-local" required={!editing} defaultValue={value("observed_at", nowLocal())} /></Field>
            {edgeKind === "elevator" && <fieldset style={{ ...box, border: "1px solid #c9ced6", borderRadius: 8, padding: 12 }}>
              <legend>승강기 정보</legend>
              <Field label="연결하는 층" hint="쉼표로 구분. 예: -1, 1"><input name="levels_served" defaultValue={value("levels_served")} required placeholder="-1, 1" /></Field>
              <Field label="내부 폭(m)"><input name="car_width_m" defaultValue={value("car_width_m")} inputMode="decimal" /></Field>
              <Field label="내부 깊이(m)"><input name="car_depth_m" defaultValue={value("car_depth_m")} inputMode="decimal" /></Field>
              <Field label="문 폭(m)"><input name="door_width_m" defaultValue={value("door_width_m")} inputMode="decimal" /></Field>
              <Field label="운행 상태"><select name="operational_status" defaultValue={value("operational_status", "unknown")}>
                <option value="unknown">모름</option><option value="operational">정상 운행</option><option value="restricted_hours">시간 제한</option><option value="out_of_service">운행 중지</option></select></Field>
              <Field label="이용 시간(선택)"><input name="operating_hours" defaultValue={value("operating_hours")} maxLength={100} /></Field>
              <Field label="점자 버튼"><select name="braille_buttons" defaultValue={value("braille_buttons")}>{triOptions}</select></Field>
              <Field label="음성 안내"><select name="voice_announcement" defaultValue={value("voice_announcement")}>{triOptions}</select></Field>
              <Field label="출입증 필요"><select name="requires_permit" defaultValue={value("requires_permit")}>{triOptions}</select></Field>
            </fieldset>}
            <Evidence memoName="note" memo={value("note")} withPhotos={!editing} />
          </>}
          <button type="submit" disabled={busy}>{busy ? "저장 중…" : editing ? "수정 내용 저장" : "승인 대기로 저장"}</button>
          {message && <p role={message.ok ? "status" : "alert"} style={{ color: message.ok ? "#146c43" : "#a02020" }}>{message.text}</p>}
        </form>
      )}
    </div>
  );
}
