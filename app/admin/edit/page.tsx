import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { adminAllowed, localhostRedirect, reviewerName } from "../gate.ts";
import EntryForm, { type Editing } from "../entry/entry-form";
import { AdminError, getPending, isEditTarget, surveyIndex, type SurveyIndex } from "../survey-db.ts";

export const dynamic = "force-dynamic";
export const metadata = { title: "ModuIeum 관리자 · 수정", robots: { index: false, follow: false } };

const entryOf = { sites: "site", nodes: "node", edges: "edge" } as const;

export default async function EditPage({ searchParams }: { searchParams: Promise<{ target?: string; id?: string }> }) {
  const host = (await headers()).get("host");
  if (!adminAllowed(host)) notFound();
  const query = await searchParams;
  const target = query.target, id = Number(query.id);
  if (!isEditTarget(target) || !Number.isSafeInteger(id) || id <= 0) notFound();
  const local = localhostRedirect(host, `/admin/edit?target=${target}&id=${id}`);
  if (local) redirect(local);
  let index: SurveyIndex | undefined;
  let editing: Editing | undefined;
  let problem = "";
  if (!reviewerName()) problem = "MODUIEUM_ADMIN_NAME을 .env.local에 설정해야 수정할 수 있습니다.";
  else {
    try {
      const [loadedIndex, current] = await Promise.all([surveyIndex(), getPending(target, id)]);
      index = loadedIndex;
      editing = { entry: entryOf[target], id, row: current.row, elevator: current.elevator };
    } catch (error) {
      problem = error instanceof AdminError ? error.message : "항목을 불러오지 못했습니다.";
    }
  }
  return (
    <main style={{ maxWidth: 960, margin: "0 auto", padding: 24 }}>
      <p><Link href="/admin">← 승인 대기 목록</Link></p>
      <h1>승인 대기 항목 수정 · #{id}</h1>
      <p>저장해도 승인 대기 상태는 그대로입니다. 사진은 승인 대기 목록의 &quot;사진 추가&quot;로 올립니다.</p>
      {problem && <p role="alert" style={{ color: "#a02020" }}>{problem}</p>}
      {index && editing && <EntryForm index={index} editing={editing} kakaoKey={process.env.NEXT_PUBLIC_KAKAO_JS_KEY?.trim() ?? ""} />}
    </main>
  );
}
