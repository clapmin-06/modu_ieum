import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { adminAllowed, localhostRedirect, reviewerName } from "../gate.ts";
import { AdminError, surveyIndex, type SurveyIndex } from "../survey-db.ts";
import EntryForm from "./entry-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "ModuIeum 관리자 · 입력", robots: { index: false, follow: false } };

export default async function EntryPage() {
  const host = (await headers()).get("host");
  if (!adminAllowed(host)) notFound();
  const local = localhostRedirect(host, "/admin/entry");
  if (local) redirect(local);
  const reviewer = reviewerName();
  let index: SurveyIndex | undefined;
  let problem = "";
  if (!reviewer) problem = "MODUIEUM_ADMIN_NAME을 .env.local에 설정해야 입력할 수 있습니다.";
  else {
    try {
      index = await surveyIndex();
    } catch (error) {
      problem = error instanceof AdminError ? error.message : "목록을 불러오지 못했습니다.";
    }
  }
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: 24 }}>
      <p><Link href="/admin">← 승인 대기 목록</Link></p>
      <h1>ModuIeum 관리자 · 현장 조사 입력</h1>
      <p>입력한 항목은 모두 <strong>승인 대기</strong> 상태로 저장되며, 승인 화면에서 승인해야 공개 데이터가 됩니다. 입력자: <strong>{reviewer ?? "미설정"}</strong>.</p>
      <p>모르는 값은 <strong>비워 두세요.</strong> 비워 두면 &quot;확인 안 됨&quot;으로 저장되고, 추측해서 넣으면 잘못된 근거가 됩니다.</p>
      <details open style={{ border: "1px solid #c9ced6", borderRadius: 8, padding: 12, margin: "16px 0" }}>
        <summary><strong>입력 방법 (처음이면 읽어 보세요)</strong></summary>
        <p>지도를 그린다고 생각하세요.</p>
        <ul>
          <li><strong>조사 장소</strong> = 조사하는 <strong>건물 하나</strong>. 예: 경영관 (이미 있으면 새로 만들지 않습니다)</li>
          <li><strong>노드</strong> = 지도 위의 <strong>점</strong>. 출입구, 승강기 앞, 복도 모서리처럼 사람이 서 있을 수 있는 위치</li>
          <li><strong>구간</strong> = 점과 점을 잇는 <strong>선</strong>. 복도, 문, 승강기처럼 걸어서(또는 타고서) 지나가는 길</li>
        </ul>
        <p><strong>순서:</strong> 조사 장소 → 노드(점들) → 구간(점 잇기). 같은 조사 장소를 고르면 그 장소의 점만 선택지에 나옵니다.</p>
        <p><strong>시설은 &quot;양쪽 점&quot;을 시작과 끝으로 고릅니다.</strong></p>
        <table style={{ borderCollapse: "collapse", marginBottom: 12 }}>
          <thead><tr>{["시설", "시작 점", "끝 점", "구간 종류"].map(h => <th key={h} style={{ border: "1px solid #c9ced6", padding: "4px 10px", textAlign: "left" }}>{h}</th>)}</tr></thead>
          <tbody>
            {[["승강기", "한 층의 승강장", "다른 층의 승강장", "승강기"], ["문", "문 앞", "문 뒤", "문"], ["복도", "한쪽 끝", "반대쪽 끝", "복도"]].map(cells =>
              <tr key={cells[0]}>{cells.map((c, i) => <td key={i} style={{ border: "1px solid #c9ced6", padding: "4px 10px" }}>{c}</td>)}</tr>)}
          </tbody>
        </table>
        <ul>
          <li><strong>승강기:</strong> 층마다 &quot;승강기 승강장&quot; 노드를 하나씩 만든 뒤 잇습니다. 종류를 승강기로 바꾸면 &quot;연결하는 층&quot; 칸이 나옵니다. 승강기는 거리를 입력하지 않습니다.</li>
          <li><strong>문:</strong> 문의 폭과 문턱 높이는 문 앞→문 뒤 구간의 &quot;폭&quot;, &quot;문턱·단차 높이&quot; 칸에 넣습니다. 건물 출입문은 노드 종류 &quot;출입구&quot;로 만드세요.</li>
        </ul>
        <p><strong>메모와 사진:</strong> 조사 장소, 노드, 구간마다 메모와 사진(최대 5장)을 바로 붙일 수 있습니다. 승인하는 사람이 이 메모와 사진을 근거로 봅니다. 노드와 구간에는 <strong>조사(확인)한 일시</strong>를 꼭 적어 주세요. 요청한 시각은 자동으로 기록되고, 나중에 정보가 얼마나 오래됐는지 확인하는 데 쓰입니다.</p>
        <p><strong>필수 입력:</strong> 노드는 종류·좌표·층, 구간은 시작·끝 노드와 종류만 필요합니다. 폭, 문턱 높이, 경사 같은 값은 <strong>직접 재거나 확인한 것만</strong> 넣고, 모르면 비워 두세요.</p>
      </details>
      {problem && <p role="alert" style={{ color: "#a02020" }}>{problem}</p>}
      {index && <EntryForm index={index} kakaoKey={process.env.NEXT_PUBLIC_KAKAO_JS_KEY?.trim() ?? ""} />}
    </main>
  );
}
