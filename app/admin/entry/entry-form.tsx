"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import type { SurveyIndex } from "../survey-db.ts";

type Entry = "site" | "node" | "edge" | "observation";
const entries: Record<Entry, string> = { site: "조사 장소(건물)", node: "노드(점: 출입구·승강기 앞 등)", edge: "구간(선: 복도·승강기 등)", observation: "관측 기록(증거 메모)" };
const box = { display: "grid", gap: 12, maxWidth: 560 } as const;
const row = { display: "grid", gap: 4 } as const;
const triOptions = <><option value="">모름(비워 둠)</option><option value="true">예</option><option value="false">아니오</option></>;

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label style={row}><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export default function EntryForm({ index }: { index: SurveyIndex }) {
  const router = useRouter();
  const [entry, setEntry] = useState<Entry>("site");
  const [siteId, setSiteId] = useState(index.sites[0] ? String(index.sites[0].site_id) : "");
  const [edgeKind, setEdgeKind] = useState("corridor");
  const [targetType, setTargetType] = useState("node");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const nodes = useMemo(() => index.nodes.filter(n => String(n.site_id) === siteId), [index, siteId]);
  const edges = useMemo(() => index.edges.filter(e => String(e.site_id) === siteId), [index, siteId]);
  const nodeLabel = (n: SurveyIndex["nodes"][number]) => `#${n.node_id} ${n.name ?? n.kind} · ${n.level}층${n.verification_status === "rejected" ? " (반려됨)" : ""}`;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setMessage(null);
    const body = { entry, ...Object.fromEntries(new FormData(form)) };
    const res = await fetch("/api/admin/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => null)) as { error?: string; row?: Record<string, unknown> } | null;
    setBusy(false);
    if (!res.ok) return setMessage({ ok: false, text: data?.error ?? "저장하지 못했습니다." });
    setMessage({ ok: true, text: `${entries[entry]}을(를) 승인 대기로 저장했습니다. 승인 화면에서 확인하세요.` });
    form.reset();
    router.refresh();
  }

  const siteSelect = (
    <Field label="조사 장소">
      <select name="site_id" required value={siteId} onChange={e => setSiteId(e.target.value)}>
        {index.sites.map(s => <option key={s.site_id} value={s.site_id}>#{s.site_id} {s.name}{s.verification_status === "rejected" ? " (반려됨)" : ""}</option>)}
      </select>
    </Field>
  );
  const nodeSelect = (name: string, label: string) => (
    <Field label={label}><select name={name} required defaultValue=""><option value="" disabled>선택</option>{nodes.map(n => <option key={n.node_id} value={n.node_id}>{nodeLabel(n)}</option>)}</select></Field>
  );
  const needsSite = entry !== "site";

  return (
    <div>
      <Field label="무엇을 입력할까요?">
        <select value={entry} onChange={e => { setEntry(e.target.value as Entry); setMessage(null); }}>
          {(Object.keys(entries) as Entry[]).map(key => <option key={key} value={key}>{entries[key]}</option>)}
        </select>
      </Field>
      {needsSite && index.sites.length === 0 && <p role="alert">먼저 조사 장소를 하나 입력해 주세요.</p>}
      {(!needsSite || index.sites.length > 0) && (
        <form key={entry} onSubmit={submit} style={{ ...box, marginTop: 16 }}>
          <h2>{entries[entry]}</h2>
          {entry === "site" && <>
            <Field label="건물 이름" hint="조사할 건물 하나의 이름입니다. 이미 있는 건물이면 새로 만들지 마세요."><input name="name" required maxLength={80} placeholder="예: 경영관" /></Field>
            <Field label="설명(선택)"><textarea name="description" maxLength={500} rows={3} /></Field>
          </>}
          {entry === "node" && <>
            {siteSelect}
            <Field label="어떤 점인가요?"><select name="kind" defaultValue="entrance">
              <option value="entrance">출입구</option><option value="junction">복도 교차점</option><option value="door">문</option>
              <option value="elevator_landing">승강기 승강장</option><option value="stairs_end">계단 끝</option><option value="ramp_end">경사로 끝</option></select></Field>
            <Field label="이름(선택)" hint="예: 정문, 후문, 승강기 앞"><input name="name" maxLength={80} /></Field>
            <Field label="좌표(위도, 경도)" hint="지도 앱에서 복사한 값을 그대로 붙여넣으세요. 예: 37.5649, 126.9388"><input name="coordinates" required placeholder="37.5649, 126.9388" /></Field>
            <Field label="층" hint="지하 1층은 -1, 1층은 1"><input name="level" required placeholder="1" inputMode="numeric" /></Field>
            <Field label="OSM 노드 ID(선택)" hint="바깥 보행망과 연결되는 노드가 있을 때만"><input name="osm_node_id" inputMode="numeric" /></Field>
            <Field label="운영시간(선택)" hint="OSM 형식. 예: Mo-Fr 07:00-22:00"><input name="opening_hours" maxLength={100} /></Field>
            <Field label="출입 정책"><select name="access_policy" defaultValue="unknown">
              <option value="unknown">모름</option><option value="public">누구나 출입</option><option value="customers">이용객만</option>
              <option value="permit_required">출입증 필요</option><option value="staff_only">직원 전용</option><option value="closed">폐쇄</option></select></Field>
          </>}
          {entry === "edge" && <>
            {siteSelect}
            {nodeSelect("from_node_id", "시작 점(노드)")}
            {nodeSelect("to_node_id", "끝 점(노드)")}
            <Field label="어떤 길인가요?"><select name="kind" value={edgeKind} onChange={e => setEdgeKind(e.target.value)}>
              <option value="corridor">복도</option><option value="door">문</option><option value="elevator">승강기</option>
              <option value="ramp">경사로</option><option value="steps">계단</option><option value="connector">외부 연결</option></select></Field>
            <Field label="거리(m, 선택)" hint="비워 두면 두 노드 좌표로 계산합니다"><input name="distance_m" inputMode="decimal" /></Field>
            <Field label="휠체어 통행 가능"><select name="wheelchair_passable" defaultValue="">{triOptions}</select></Field>
            <Field label="폭(m, 선택)" hint="직접 잰 값만. 모르면 비워 두세요."><input name="width_m" inputMode="decimal" /></Field>
            <Field label="문턱·단차 높이(m, 선택)" hint="없으면 0, 모르면 비워 두세요."><input name="threshold_height_m" inputMode="decimal" /></Field>
            <Field label="경사(%, 선택)"><input name="slope_percent" inputMode="decimal" /></Field>
            <Field label="계단 수(선택)" hint="계단이 없으면 0, 모르면 비워 두세요."><input name="step_count" inputMode="numeric" /></Field>
            <Field label="바닥 재질(선택)"><input name="surface" maxLength={40} /></Field>
            <Field label="단방향(시작 → 끝만 통행)"><select name="one_way" defaultValue=""><option value="">아니오</option><option value="true">예</option></select></Field>
            {edgeKind === "elevator" && <fieldset style={{ ...box, border: "1px solid #c9ced6", borderRadius: 8, padding: 12 }}>
              <legend>승강기 정보</legend>
              <Field label="연결하는 층" hint="쉼표로 구분. 예: -1, 1"><input name="levels_served" required placeholder="-1, 1" /></Field>
              <Field label="내부 폭(m)"><input name="car_width_m" inputMode="decimal" /></Field>
              <Field label="내부 깊이(m)"><input name="car_depth_m" inputMode="decimal" /></Field>
              <Field label="문 폭(m)"><input name="door_width_m" inputMode="decimal" /></Field>
              <Field label="운행 상태"><select name="operational_status" defaultValue="unknown">
                <option value="unknown">모름</option><option value="operational">정상 운행</option><option value="restricted_hours">시간 제한</option><option value="out_of_service">운행 중지</option></select></Field>
              <Field label="이용 시간(선택)"><input name="operating_hours" maxLength={100} /></Field>
              <Field label="점자 버튼"><select name="braille_buttons" defaultValue="">{triOptions}</select></Field>
              <Field label="음성 안내"><select name="voice_announcement" defaultValue="">{triOptions}</select></Field>
              <Field label="출입증 필요"><select name="requires_permit" defaultValue="">{triOptions}</select></Field>
            </fieldset>}
          </>}
          {entry === "observation" && <>
            {siteSelect}
            <Field label="대상 종류"><select name="target_type" value={targetType} onChange={e => setTargetType(e.target.value)}>
              <option value="node">노드</option><option value="edge">구간</option><option value="site">조사 장소 전체</option></select></Field>
            <Field label="대상"><select name="target_id" required defaultValue="">
              <option value="" disabled>선택</option>
              {targetType === "site" && <option value={siteId}>장소 전체 (#{siteId})</option>}
              {targetType === "node" && nodes.map(n => <option key={n.node_id} value={n.node_id}>{nodeLabel(n)}</option>)}
              {targetType === "edge" && edges.map(e => <option key={e.edge_id} value={e.edge_id}>#{e.edge_id} {e.kind} ({e.from_node_id}→{e.to_node_id})</option>)}
            </select></Field>
            <Field label="속성" hint="영문 소문자. 예: kerb, width, elevator_operation, opening_hours"><input name="attribute" required placeholder="kerb" /></Field>
            <Field label="값"><input name="value" required maxLength={200} placeholder="예: lowered" /></Field>
            <Field label="단위(선택)"><input name="unit" maxLength={20} placeholder="m, % 등" /></Field>
            <Field label="확인한 일시"><input name="observed_at" type="datetime-local" required /></Field>
            <Field label="출처"><select name="source_type" defaultValue="field"><option value="field">현장 조사(직접 확인)</option><option value="user_report">사용자 제보</option></select></Field>
            <Field label="근거 수준" hint="제보는 '실측'을 선택할 수 없습니다"><select name="evidence_level" defaultValue="measured">
              <option value="measured">실측</option><option value="recorded">기록</option><option value="estimated">추정</option><option value="inferred">유추</option></select></Field>
            <Field label="확인 방법" hint="예: tape_measure, visual, photo"><input name="method" required maxLength={40} /></Field>
            <Field label="메모(선택)"><textarea name="note" maxLength={500} rows={3} /></Field>
          </>}
          <button type="submit" disabled={busy}>{busy ? "저장 중…" : "승인 대기로 저장"}</button>
          {message && <p role={message.ok ? "status" : "alert"} style={{ color: message.ok ? "#146c43" : "#a02020" }}>{message.text}</p>}
        </form>
      )}
    </div>
  );
}
