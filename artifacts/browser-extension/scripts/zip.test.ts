import { inflateRawSync, crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createZip } from "./zip.ts";

interface Parsed {
  name: string;
  data: Buffer;
  crcOk: boolean;
}

/** Minimal independent reader: walks the central directory like a real unzipper. */
function readZip(buf: Buffer): Parsed[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(eocd).toBeGreaterThan(-1);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out: Parsed[] = [];
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(p)).toBe(0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    expect(buf.readUInt32LE(lho)).toBe(0x04034b50);
    const lNlen = buf.readUInt16LE(lho + 26);
    const lElen = buf.readUInt16LE(lho + 28);
    const start = lho + 30 + lNlen + lElen;
    const body = buf.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
    expect(data.length).toBe(usize);
    out.push({ name, data, crcOk: crc32(data) === crc });
    p += 46 + nlen + elen + clen;
  }
  return out;
}

describe("createZip", () => {
  it("round-trips files with correct CRCs, compressing text and storing tiny/incompressible data", () => {
    const text = Buffer.from("hello readwell ".repeat(200));
    const tiny = Buffer.from("x");
    const zip = createZip([
      { name: "manifest.json", data: Buffer.from('{"version":"1.0.0"}') },
      { name: "assets/app.js", data: text },
      { name: "icons/a.png", data: tiny },
      { name: "ünï.txt", data: Buffer.from("utf8 names") },
    ]);
    const files = readZip(zip);
    expect(files.map((f) => f.name)).toEqual([
      "assets/app.js",
      "icons/a.png",
      "manifest.json",
      "ünï.txt",
    ]);
    expect(files.every((f) => f.crcOk)).toBe(true);
    expect(
      files.find((f) => f.name === "assets/app.js")!.data.equals(text),
    ).toBe(true);
    expect(zip.length).toBeLessThan(text.length / 4); // actually deflated
  });

  it("is deterministic: same input, byte-identical output regardless of input order", () => {
    const a = { name: "a.txt", data: Buffer.from("aaa") };
    const b = { name: "b.txt", data: Buffer.from("bbb") };
    expect(createZip([a, b]).equals(createZip([b, a]))).toBe(true);
  });

  it.each(["../evil.txt", "/abs.txt", "dir\\file.txt"])(
    "rejects unsafe entry name %s",
    (name) => {
      expect(() => createZip([{ name, data: Buffer.from("x") }])).toThrow(
        /Unsafe/,
      );
    },
  );

  it("rejects duplicate entries", () => {
    expect(() =>
      createZip([
        { name: "a", data: Buffer.from("1") },
        { name: "a", data: Buffer.from("2") },
      ]),
    ).toThrow(/Duplicate/);
  });

  it("handles an empty archive", () => {
    expect(readZip(createZip([]))).toEqual([]);
  });
});
