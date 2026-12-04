import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ageText, formatKst, isStale, STALE_DAYS } from "./format.ts";
import { adminAllowed, localhostRedirect, reviewerName } from "./gate.ts";
import PhotoUpload from "./photo-upload";
import ReviewButtons, { PublishToggle, RestoreButton } from "./review-buttons";
import {
  AdminError, listApproved, listPending, listRejected, loadPhotos, surveyTables,
  type Photo, type RejectedRow, type Row, type SurveyTarget,
} from "./survey-db.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "ModuIeum 관리자", robots: { index: false, follow: false } };

const labels: Record<SurveyTarget, string> = { sites: "조사 장소", nodes: "노드(출입구·승강기 등)", edges: "구간(복도·승강기 등)" };
const owner = { sites: "site", nodes: "node", edges: "edge" } as const;
const targets = Object.keys(surveyTables) as SurveyTarget[];
const kindText: Record<string, string> = {
  entrance: "출입구", junction: "교차점·길 위의 점", door: "문", elevator_landing: "승강기 승강장", stairs_end: "계단 끝", ramp_end: "경사로 끝",
  corridor: "복도", elevator: "승강기", ramp: "경사로", steps: "계단", connector: "바깥 길",
};
const title = (row: Row) => [row.name, kindText[String(row.kind)] ?? row.kind].filter(Boolean).join(" · ");
const memoOf = (row: Row) => String(row.note ?? row.description ?? "").trim();

/** Request time (automatic), survey date (typed in), and how old the survey date is. */
function Dates({ row, now }: { row: Row; now: Date }) {
  const requested = formatKst(row.created_at);
  const surveyed = formatKst(row.observed_at);
  const age = ageText(row.observed_at, now);
  return (
    <p style={{ margin: "4px 0" }}>
      요청일시 <strong>{requested ?? "기록 없음"}</strong>
      {"observed_at" in row && <> · 조사일 <strong>{surveyed ?? "기록 없음(OSM 후보 등)"}</strong>{age && ` (${age})`}</>}
      {isStale(row.observed_at, now) && <strong style={{ color: "#a35c09" }}> · {STALE_DAYS}일 넘은 정보라 현재와 다를 수 있습니다</strong>}
    </p>
  );
}

function Photos({ photos }: { photos: Photo[] }) {
  if (!photos.length) return <p style={{ margin: "4px 0" }}>첨부된 사진이 없습니다.</p>;
  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
      {photos.map(photo => photo.url
        ? <span key={photo.id} style={{ display: "grid", gap: 4 }}><a href={photo.url} target="_blank" rel="noreferrer" title="새 창에서 크게 보기 (링크는 10분 뒤 만료)">
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed storage URL */}
            <img src={photo.url} alt={`현장 사진 #${photo.id}`} loading="lazy" width={160} height={120}
              style={{ objectFit: "cover", borderRadius: 6, border: "1px solid #c9ced6" }} />
          </a><PublishToggle id={photo.id} published={photo.published} /></span>
        : <span key={photo.id}>사진 #{photo.id} (링크를 만들지 못했습니다)</span>)}
    </div>
  );
}

const passText = (value: unknown) => (value === true ? "가능" : value === false ? "불가" : "모름");

function Memo({ row }: { row: Row }) {
  const memo = memoOf(row);
  return <p style={{ margin: "4px 0" }}>메모: {memo ? <span style={{ whiteSpace: "pre-wrap" }}>{memo}</span> : "없음"}</p>;
}

export default async function AdminPage() {
  const host = (await headers()).get("host");
  if (!adminAllowed(host)) notFound();
  const local = localhostRedirect(host, "/admin");
  if (local) redirect(local);
  const reviewer = reviewerName();
  const now = new Date();
  let pending: Record<SurveyTarget, Row[]> | undefined;
  let rejected: Record<SurveyTarget, RejectedRow[]> | undefined;
  let approved: Record<SurveyTarget, Row[]> | undefined;
  let photos: Record<string, Photo[]> | undefined;
  let problem = "";
  let photoNotice = "";
  if (!reviewer) problem = "MODUIEUM_ADMIN_NAME을 .env.local에 설정해야 승인할 수 있습니다.";
  else {
    try {
      let loaded: Record<string, Photo[]> | null;
      [pending, approved, rejected, loaded] = await Promise.all([listPending(), listApproved(), listRejected(), loadPhotos().catch(() => null)]);
      // Photos are optional: if they cannot be loaded (e.g. the photo migration is not applied yet) approvals still work.
      photos = loaded ?? {};
      if (!loaded) photoNotice = "사진 정보를 불러오지 못했습니다. 사진 마이그레이션(20261202130000_moduieum_survey_photos_dates.sql)을 DB에 적용했는지 확인해 주세요. 그동안에도 사진 없이 승인·반려는 할 수 있습니다.";
    } catch (error) {
      problem = error instanceof AdminError ? error.message : "목록을 불러오지 못했습니다.";
    }
  }
  const rejectedCount = rejected ? targets.reduce((n, target) => n + rejected![target].length, 0) : 0;
  return (
    <main>
      <h1>ModuIeum 관리자 · 승인 대기</h1>
      <p>로컬 전용 화면입니다. 승인자: <strong>{reviewer ?? "미설정"}</strong>. 승인 순서는 조사 장소 → 노드 → 구간입니다.</p>
      <p><Link href="/admin/entry" className="action-link">+ 현장 조사 결과 입력하기</Link></p>
      <p>승인하기 전에 각 항목의 <strong>메모와 사진(근거)</strong>을 확인하세요. 사진은 비공개로 저장됩니다. &quot;공개하기&quot;를 누른 사진만, 해당 항목이 승인된 동안 길찾기 사용자에게 보입니다.</p>
      {problem && <p role="alert" style={{ color: "#a02020" }}>{problem}</p>}
      {photoNotice && <p role="status" style={{ color: "#a35c09" }}>{photoNotice}</p>}
      {pending && photos && targets.map(target => (
        <section key={target} aria-labelledby={"h-" + target}>
          <h2 id={"h-" + target}>{labels[target]} ({pending![target].length})</h2>
          {pending![target].length === 0 && <p>대기 중인 항목이 없습니다.</p>}
          {pending![target].map(row => {
            const id = Number(row[surveyTables[target].id]);
            return (
              <article key={id}>
                <p><strong>#{id}</strong> {title(row)}</p>
                <Dates row={row} now={now} />
                {target !== "sites" && <p style={{ margin: "4px 0" }}>휠체어 통행: <strong>{passText(row.wheelchair_passable)}</strong></p>}
                <Memo row={row} />
                <Photos photos={photos![owner[target] + ":" + id] ?? []} />
                <PhotoUpload target={owner[target]} id={id} />
                <p style={{ margin: "4px 0" }}><Link href={`/admin/edit?target=${target}&id=${id}`}>내용 수정</Link></p>
                <details><summary>상세 보기</summary>
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(row, null, 2)}</pre>
                </details>
                <ReviewButtons target={target} id={id} />
              </article>
            );
          })}
        </section>
      ))}
      {approved && (
        <section aria-labelledby="h-approved" style={{ marginTop: 32 }}>
          <h2 id="h-approved">승인된 항목 ({targets.reduce((n, target) => n + approved![target].length, 0)})</h2>
          <p>내용을 고치려면 승인을 취소하세요. 승인 대기로 돌아가며, 다시 승인하기 전까지 길찾기에서 빠집니다.</p>
          {targets.map(target => approved![target].map(row => {
            const id = Number(row[surveyTables[target].id]);
            return (
              <article key={target + id}>
                <p><strong>{labels[target]} #{id}</strong> {title(row)}</p>
                <Dates row={row} now={now} />
                <Photos photos={photos?.[owner[target] + ":" + id] ?? []} />
                <details><summary>상세 보기</summary>
                  <Memo row={row} />
                  <pre style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{JSON.stringify(row, null, 2)}</pre>
                </details>
                <RestoreButton target={target} id={id} label="승인 취소" />
              </article>
            );
          }))}
        </section>
      )}
      {rejected && (
        <section aria-labelledby="h-rejected" style={{ marginTop: 32 }}>
          <h2 id="h-rejected">반려된 항목 ({rejectedCount})</h2>
          <p>반려한 항목을 승인 대기로 되돌릴 수 있습니다. 조사 장소가 반려 상태이면 그 아래 노드는 승인할 수 없습니다.</p>
          {rejectedCount === 0 && <p>반려된 항목이 없습니다.</p>}
          {targets.map(target => rejected![target].map(({ row, reason, reviewer: by }) => {
            const id = Number(row[surveyTables[target].id]);
            return (
              <article key={target + id}>
                <p><strong>{labels[target]} #{id}</strong> {title(row)}</p>
                <Dates row={row} now={now} />
                {target !== "sites" && <p style={{ margin: "4px 0" }}>휠체어 통행: <strong>{passText(row.wheelchair_passable)}</strong></p>}
                <Memo row={row} />
                <Photos photos={photos?.[owner[target] + ":" + id] ?? []} />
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
