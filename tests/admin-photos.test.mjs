import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { cleanPhoto, detectImage, MAX_INPUT_BYTES, PhotoError } from "../app/admin/photos.ts";

const blank = (width, height, channels = 3) => sharp({ create: { width, height, channels, background: channels === 4 ? { r: 10, g: 120, b: 90, alpha: 0.4 } : "#7a8" } });
const withGps = () => blank(400, 300).jpeg().withExif({
  IFD0: { Make: "TestCam", Copyright: "someone" },
  IFD3: { GPSLatitudeRef: "N", GPSLatitude: "37/1 33/1 54/1", GPSLongitudeRef: "E", GPSLongitude: "126/1 56/1 20/1" },
}).toBuffer();
const rejects = (promise, pattern) => assert.rejects(promise, error => error instanceof PhotoError && pattern.test(error.message));

test("detects the real format from magic bytes, not the name", async () => {
  assert.equal(detectImage(await blank(8, 8).jpeg().toBuffer()), "jpeg");
  assert.equal(detectImage(await blank(8, 8).png().toBuffer()), "png");
  assert.equal(detectImage(await blank(8, 8).webp().toBuffer()), "webp");
  assert.equal(detectImage(Buffer.from("<html>not an image</html>")), null);
  assert.equal(detectImage(new Uint8Array(0)), null);
});

test("cleaning removes EXIF (GPS, camera) and keeps a valid JPEG", async () => {
  const input = await withGps();
  assert.ok((await sharp(input).metadata()).exif, "test fixture must carry EXIF");
  assert.ok(input.includes(Buffer.from("TestCam")));
  const { data, width, height } = await cleanPhoto(input);
  assert.equal(detectImage(data), "jpeg");
  assert.equal((await sharp(data).metadata()).exif, undefined);
  assert.equal(data.includes(Buffer.from("TestCam")), false);
  assert.equal(data.includes(Buffer.from("someone")), false);
  assert.deepEqual([width, height], [400, 300]);
});

test("large photos are scaled down to 2000px on the long side, small ones are not enlarged", async () => {
  const big = await cleanPhoto(await blank(4000, 3000).jpeg().toBuffer());
  assert.deepEqual([big.width, big.height], [2000, 1500]);
  const small = await cleanPhoto(await blank(120, 80).jpeg().toBuffer());
  assert.deepEqual([small.width, small.height], [120, 80]);
});

test("EXIF orientation is applied before the tag is dropped", async () => {
  const rotated = await blank(400, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const { data, width, height } = await cleanPhoto(rotated);
  assert.deepEqual([width, height], [300, 400]);
  assert.equal((await sharp(data).metadata()).orientation, undefined);
});

test("PNG with transparency and WebP are converted to JPEG", async () => {
  for (const input of [await blank(50, 50, 4).png().toBuffer(), await blank(50, 50).webp().toBuffer()]) {
    const { data } = await cleanPhoto(input);
    assert.equal(detectImage(data), "jpeg");
  }
});

test("the same photo always produces the same hash (used to block duplicates)", async () => {
  const input = await withGps();
  assert.equal((await cleanPhoto(input)).sha256, (await cleanPhoto(input)).sha256);
  const other = await blank(400, 300).jpeg({ quality: 40 }).toBuffer();
  assert.notEqual((await cleanPhoto(input)).sha256, (await cleanPhoto(other)).sha256);
  assert.match((await cleanPhoto(input)).sha256, /^[0-9a-f]{64}$/);
});

test("rejects empty, non-image, corrupt and oversized files", async () => {
  await rejects(cleanPhoto(new Uint8Array(0)), /빈 파일/);
  await rejects(cleanPhoto(Buffer.from("just some text, not a picture")), /JPEG, PNG, WebP/);
  const corrupt = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 7)]);
  await rejects(cleanPhoto(corrupt), /읽을 수 없습니다/);
  const huge = Buffer.alloc(MAX_INPUT_BYTES + 1, 0xff);
  await rejects(cleanPhoto(huge), /10MB/);
});
