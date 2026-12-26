import assert from "node:assert/strict";
import { test } from "node:test";
import { mediaTypeOf, sniffImage } from "../src/index.js";

const bytes = (...parts: Array<string | number[]>) => Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))));
const text = Buffer.from("just words, naïve ones");

test("what a file is follows from its first bytes, then its name, then whether it reads as text", () => {
  const of = (name: string, head: Uint8Array) => mediaTypeOf(name, head);
  assert.equal(of("photo.png", bytes("\xff\xd8\xff\xe0")), "image/jpeg");
  assert.equal(of("model", bytes("glTF", [2, 0, 0, 0])), "model/gltf-binary");
  assert.equal(of("report.txt", bytes("%PDF-1.7")), "application/pdf");
  assert.equal(of("clip.mp4", bytes([0, 0, 0, 24], "ftypisom")), "video/mp4");
  assert.equal(of("song.m4a", bytes([0, 0, 0, 24], "ftypM4A ")), "audio/mp4");
  assert.equal(of("clip.mov", bytes([0, 0, 0, 24], "ftypqt  ")), "video/quicktime");
  assert.equal(of("photo", bytes([0, 0, 0, 24], "ftypheic")), "image/heic");
  assert.equal(of("talk.bin", bytes("RIFF", [1, 0, 0, 0], "WAVEfmt ")), "audio/wav");
  // Zips that go by another name are what the name says.
  assert.equal(of("table.xlsx", bytes("PK\x03\x04")), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(of("part.3mf", bytes("PK\x03\x04")), "model/3mf");
  assert.equal(of("photo.png", bytes("PK\x03\x04")), "application/zip");

  assert.equal(of("lamp.STL", text), "model/stl");
  assert.equal(of("page.html", text), "text/html");
  assert.equal(of("chart.svg", text), "image/svg+xml");
  assert.equal(of("data.json", text), "application/json");
  assert.equal(of("main.rs", text), "text/plain");
  assert.equal(of("Makefile", text), "text/plain");
  assert.equal(of("empty", new Uint8Array()), "text/plain");
  assert.equal(of("cut-in-a-letter", text.subarray(0, text.indexOf(0xc3) + 1)), "text/plain");
  assert.equal(of("data.bin", bytes([1, 0, 2])), "application/octet-stream");
  assert.equal(of("latin", bytes("caf\xe9 au lait")), "application/octet-stream");
});

test("a picture's size is read from its first bytes", () => {
  const webp = (kind: string, ...rest: number[]) => bytes("RIFF", [0, 0, 0, 0], "WEBP", kind, [0, 0, 0, 0], rest);
  assert.deepEqual(sniffImage(webp("VP8X", 0, 0, 0, 0, 0x7f, 0x07, 0, 0x37, 0x04, 0)), { mediaType: "image/webp", width: 1920, height: 1080 });
  assert.deepEqual(sniffImage(webp("VP8 ", 0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0x01, 0xf0, 0x00)), { mediaType: "image/webp", width: 320, height: 240 });
  // Lossless: 14 bits each, less one.
  const packed = (99 | (49 << 14)) >>> 0;
  assert.deepEqual(sniffImage(webp("VP8L", 0x2f, packed & 255, (packed >> 8) & 255, (packed >> 16) & 255, (packed >> 24) & 255, 0, 0, 0, 0, 0)), { mediaType: "image/webp", width: 100, height: 50 });
  assert.deepEqual(sniffImage(bytes("GIF89a", [2, 1, 3, 0])), { mediaType: "image/gif", width: 258, height: 3 });
  assert.equal(sniffImage(text), undefined);
});
