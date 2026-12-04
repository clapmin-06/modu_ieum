"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) return "";
  return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "처리하지 못했습니다.";
}

function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(url: string, body: unknown) {
    setBusy(true);
    setError("");
    const problem = await send(url, body);
    setBusy(false);
    if (problem) setError(problem);
    else router.refresh();
  }
  return { busy, error, run };
}

export default function ReviewButtons({ target, id }: { target: string; id: number }) {
  const { busy, error, run } = useAction();
  function decide(decision: "verified" | "rejected") {
    let reason = "";
    if (decision === "rejected") {
      reason = window.prompt("반려 사유를 입력하세요")?.trim() ?? "";
      if (!reason) return;
    } else if (!window.confirm("승인하면 공개 경로 계산에 반영될 수 있습니다. 승인할까요?")) return;
    void run("/api/admin/review", { target, id, decision, reason });
  }
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button className="primary" disabled={busy} onClick={() => decide("verified")}>승인</button>
      <button className="danger" disabled={busy} onClick={() => decide("rejected")}>반려</button>
      {error && <span role="alert" style={{ color: "#a02020" }}>{error}</span>}
    </div>
  );
}

export function PublishToggle({ id, published }: { id: number; published: boolean }) {
  const { busy, error, run } = useAction();
  function toggle() {
    if (!published && !window.confirm("사진에 얼굴, 차량 번호판 등 개인을 알아볼 수 있는 것이 없는지 확인했나요? 공개하면 항목이 승인된 동안 누구나 볼 수 있습니다.")) return;
    void run("/api/admin/photos/publish", { id, published: !published });
  }
  return (
    <span style={{ display: "grid", gap: 2, justifyItems: "start" }}>
      <button type="button" disabled={busy} aria-pressed={published} onClick={toggle}>{published ? "공개 중 · 내리기" : "비공개 · 공개하기"}</button>
      {error && <span role="alert" style={{ color: "#a02020" }}>{error}</span>}
    </span>
  );
}

export function RestoreButton({ target, id, label = "승인 대기로 복원" }: { target: string; id: number; label?: string }) {
  const { busy, error, run } = useAction();
  function restore() {
    const reason = window.prompt("승인 대기로 되돌립니다. 사유(선택)를 입력하세요. 비워도 됩니다.");
    if (reason === null) return; // cancelled
    void run("/api/admin/restore", { target, id, reason: reason.trim() });
  }
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button disabled={busy} onClick={restore}>{label}</button>
      {error && <span role="alert" style={{ color: "#a02020" }}>{error}</span>}
    </div>
  );
}
