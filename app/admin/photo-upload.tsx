"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

const MAX_FILES = 5;
export const photoAccept = "image/jpeg,image/png,image/webp";

export type PhotoOwner = "site" | "node" | "edge";

/** Uploads photos for one site, node or edge. The server removes location data before storing. */
export async function uploadPhotos(target: PhotoOwner, id: number, files: File[]) {
  if (files.length > MAX_FILES) return { ok: false, text: `사진은 한 번에 ${MAX_FILES}장까지 올릴 수 있습니다.` };
  const body = new FormData();
  body.set("target", target);
  body.set("id", String(id));
  for (const file of files) body.append("photos", file);
  const res = await fetch("/api/admin/photos", { method: "POST", body });
  const data = (await res.json().catch(() => null)) as { error?: string; results?: { ok: boolean; error?: string }[] } | null;
  if (!res.ok || !data?.results) return { ok: false, text: data?.error ?? "사진을 올리지 못했습니다." };
  const done = data.results.filter(item => item.ok).length;
  const errors = [...new Set(data.results.filter(item => !item.ok).map(item => item.error ?? "실패"))];
  if (!errors.length) return { ok: true, text: `사진 ${done}장을 올렸습니다.` };
  return { ok: false, text: `사진 ${done}장 성공, ${data.results.length - done}장 실패: ${errors.join(" / ")}` };
}

export default function PhotoUpload({ target, id }: { target: PhotoOwner; id: number }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  async function submit() {
    const files = Array.from(input.current?.files ?? []);
    if (!files.length) return setMessage({ ok: false, text: "올릴 사진을 선택해 주세요." });
    setBusy(true);
    setMessage(null);
    const result = await uploadPhotos(target, id, files);
    setBusy(false);
    setMessage(result);
    if (input.current) input.current.value = "";
    if (result.ok) router.refresh();
  }
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", margin: "8px 0" }}>
      <label>
        <span style={{ marginRight: 8 }}>사진 추가</span>
        <input ref={input} type="file" accept={photoAccept} multiple />
      </label>
      <button type="button" disabled={busy} onClick={submit}>{busy ? "올리는 중…" : "올리기"}</button>
      {message && <span role={message.ok ? "status" : "alert"} style={{ color: message.ok ? "#146c43" : "#a02020" }}>{message.text}</span>}
    </div>
  );
}
