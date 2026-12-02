import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { adminAllowed, reviewerName } from "./gate.ts";
import ReviewButtons, { RestoreButton } from "./review-buttons";
import { AdminError, listPending, listRejected, surveyTables, type RejectedRow, type Row, type SurveyTarget } from "./survey-db.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "ModuIeum 관리자", robots: { index: false, follow: false } };

const labels: Record<SurveyTarget, string> = { sites: "조사 장소", nodes: "노드(출입구·승강기 등)", edges: "구간(복도·승강기 등)", observations: "관측 기록" };
const targets = Object.keys(surveyTables) as SurveyTarget[];
const card = { border: "1px solid #c9ced6", borderRadius: 8, padding: 12, marginBottom: 12 } as const;
const title = (row: Row) => String(row.name ?? row.kind ?? row.attribute ?? "");

export default async function AdminPage() {
  if (!adminAllowed((await headers()).get("host"))) notFound();
  const reviewer = reviewerName();
  let pending: Record<SurveyTarget, Row[]> | undefined;
  let rejected: Record<SurveyTarget, RejectedRow[]> | undefined;
  let problem = "";
  if (!reviewer) problem = "MODUIEUM_ADMIN_NAME을 .env.local에 설정해야 승인할 수 있습니다.";
  else {
    try {
      [pending, rejected] = await Promise.all([listPending(), listRejected()]);
    } catch (error) {
      problem = error instanceof AdminError ? error.message : "목록을 불러오지 못했습니다.";
    }
  }
  const rejectedCount = rejected ? targets.reduce((n, target) => n + rejected![target].length, 0) : 0;
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: 24 }}>
      <h1>ModuIeum 관리자 · 승인 대기</h1>
      <p>로컬 전용 화면입니다. 승인자: <strong>{reviewer ?? "미설정"}</strong>. 승인 순서는 조사 장소 → 노드 → 구간입니다.</p>
      <p><Link href="/admin/entry">+ 현장 조사 결과 입력하기</Link></p>
      {problem && <p role="alert" style={{ color: "#a02020" }}>{problem}</p>}
      {pending && targets.map(target => (
        <section key={target} aria-labelledby={"h-" + target}>
          <h2 id={"h-" + target}>{labels[target]} ({pending![target].length})</h2>
          {pending![target].length === 0 && <p>대기 중인 항목이 없습니다.</p>}
          {pending![target].map(row => {
            const id = Number(row[surveyTables[target].id]);
            return (
              <article key={id} style={card}>
                <p><strong>#{id}</strong> {title(row)}</p>
                <details><summary>상세 보기</summary>
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(row, null, 2)}</pre>
                </details>
                <ReviewButtons target={target} id={id} />
              </article>
            );
          })}
        </section>
      ))}
      {rejected && (
        <section aria-labelledby="h-rejected" style={{ marginTop: 32 }}>
          <h2 id="h-rejected">반려된 항목 ({rejectedCount})</h2>
          <p>반려한 항목을 승인 대기로 되돌릴 수 있습니다. 조사 장소가 반려 상태이면 그 아래 노드는 승인할 수 없습니다.</p>
          {rejectedCount === 0 && <p>반려된 항목이 없습니다.</p>}
          {targets.map(target => rejected![target].map(({ row, reason, reviewer: by }) => {
            const id = Number(row[surveyTables[target].id]);
            return (
              <article key={target + id} style={card}>
                <p><strong>{labels[target]} #{id}</strong> {title(row)}</p>
                <p>반려 사유: {reason ?? "기록 없음"}{by ? ` · ${by}` : ""}</p>
                <details><summary>상세 보기</summary>
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(row, null, 2)}</pre>
                </details>
                <RestoreButton target={target} id={id} />
              </article>
            );
          }))}
        </section>
      )}
    </main>
  );
}
