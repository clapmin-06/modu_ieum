// Photo intake for the admin: accept only real JPEG/PNG/WebP files, then re-encode to a plain JPEG so
// EXIF (GPS position, device, timestamps) and any other metadata never reach storage.
import { createHash } from "node:crypto";
import sharp from "sharp";

export class PhotoError extends Error {}

export const MAX_FILES_PER_REQUEST = 5;
export const MAX_PHOTOS_PER_TARGET = 10;
export const MAX_INPUT_BYTES = 10 * 1024 * 1024;
export const MAX_SIDE_PX = 2000;

/** Detects the real format from magic bytes; the file name and declared type are never trusted. */
export function detectImage(data: Uint8Array): "jpeg" | "png" | "webp" | null {
  const at = (i: number) => data[i];
  if (data.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpeg";
  if (data.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => at(i) === b)) return "png";
  const ascii = (from: number, to: number) => String.fromCharCode(...data.slice(from, to));
  if (data.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

export async function cleanPhoto(input: Uint8Array) {
  if (input.length === 0) throw new PhotoError("빈 파일입니다.");
  if (input.length > MAX_INPUT_BYTES) throw new PhotoError("사진은 한 장당 10MB 이하여야 합니다.");
  if (!detectImage(input)) throw new PhotoError("JPEG, PNG, WebP 사진만 올릴 수 있습니다.");
  try {
    // sharp drops all metadata by default. rotate() first applies the EXIF orientation so the picture
    // still looks right once the orientation tag is gone.
    const { data, info } = await sharp(input, { failOn: "error", limitInputPixels: 60_000_000 })
      .rotate()
      .flatten({ background: "#ffffff" })
      .resize({ width: MAX_SIDE_PX, height: MAX_SIDE_PX, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, sha256: createHash("sha256").update(data).digest("hex") };
  } catch {
    throw new PhotoError("사진을 읽을 수 없습니다. 손상된 파일이거나 너무 큰 이미지입니다.");
  }
}
