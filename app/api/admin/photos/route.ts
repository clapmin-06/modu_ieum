import { guard, reply } from "../../../admin/guard.ts";
import { cleanPhoto, MAX_FILES_PER_REQUEST, MAX_PHOTOS_PER_TARGET, PhotoError } from "../../../admin/photos.ts";
import { AdminError, isPhotoTarget, uploadPhoto } from "../../../admin/survey-db.ts";

// Multipart upload: target (site | node | edge) + id + up to 5 files. Each file is cleaned (EXIF removed,
// re-encoded to JPEG) before it is stored. Files are processed one by one so a bad file does not block the others.
export async function POST(request: Request) {
  const checked = guard(request);
  if (checked instanceof Response) return checked;
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return reply({ error: "잘못된 요청입니다." }, 400);
  }
  const target = form.get("target");
  const id = Number(form.get("id"));
  const files = form.getAll("photos").filter((entry): entry is File => entry instanceof File && entry.size > 0);
  if (!isPhotoTarget(target) || !Number.isSafeInteger(id) || id <= 0) return reply({ error: "잘못된 요청입니다." }, 400);
  if (!files.length) return reply({ error: "올릴 사진을 선택해 주세요." }, 400);
  if (files.length > MAX_FILES_PER_REQUEST) return reply({ error: "한 번에 사진 " + MAX_FILES_PER_REQUEST + "장까지 올릴 수 있습니다." }, 400);
  const results: { index: number; ok: boolean; error?: string }[] = [];
  for (const [index, file] of files.entries()) {
    try {
      const photo = await cleanPhoto(new Uint8Array(await file.arrayBuffer()));
      await uploadPhoto(target, id, photo, MAX_PHOTOS_PER_TARGET);
      results.push({ index, ok: true });
    } catch (error) {
      const expected = error instanceof PhotoError || error instanceof AdminError;
      // Unexpected failures are logged by name and message only (never request headers or keys).
      if (!expected) console.error("[admin/photos]", error instanceof Error ? error.name + ": " + error.message : "unknown error");
      results.push({ index, ok: false, error: expected ? error.message : "사진을 처리하지 못했습니다." });
      if (error instanceof AdminError && error.status === 404) break; // the target itself is missing
    }
  }
  return reply({ results });
}
