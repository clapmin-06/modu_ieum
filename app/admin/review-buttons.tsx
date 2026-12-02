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
      <button disabled={busy} onClick={() => decide("verified")}>승인</button>
      <button disabled={busy} onClick={() => decide("rejected")}>반려</button>
      {error && <span role="alert" style={{ color: "#a02020" }}>{error}</span>}
    </div>
  );
}

export function RestoreButton({ target, id }: { target: string; id: number }) {
  const { busy, error, run } = useAction();
  function restore() {
    const reason = window.prompt("복원 사유(선택)를 입력하세요. 비워도 됩니다.");
    if (reason === null) return; // cancelled
    void run("/api/admin/restore", { target, id, reason: reason.trim() });
  }
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
      <button disabled={busy} onClick={restore}>승인 대기로 복원</button>
      {error && <span role="alert" style={{ color: "#a02020" }}>{error}</span>}
    </div>
  );
}
