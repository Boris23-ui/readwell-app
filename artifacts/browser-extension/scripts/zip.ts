import { crc32, deflateRawSync } from "node:zlib";

export interface ZipEntry {
  /** POSIX-style relative path inside the archive. */
  name: string;
  data: Uint8Array;
}

// Fixed timestamp (1980-01-01 00:00:00) so identical inputs give byte-identical
// archives. That keeps checksums stable and builds reproducible.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}

/** Creates a standards-compliant ZIP (deflate, UTF-8 names) with no dependencies. */
export function createZip(entries: ZipEntry[]): Buffer {
  const sorted = [...entries].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const seen = new Set<string>();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of sorted) {
    if (
      entry.name.startsWith("/") ||
      entry.name.includes("..") ||
      entry.name.includes("\\")
    ) {
      throw new Error(`Unsafe zip entry name: ${entry.name}`);
    }
    if (seen.has(entry.name))
      throw new Error(`Duplicate zip entry: ${entry.name}`);
    seen.add(entry.name);

    const name = Buffer.from(entry.name, "utf8");
    const raw = Buffer.from(entry.data);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);

    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20), // version needed
      u16(0x0800), // flags: UTF-8 names
      u16(method),
      u16(DOS_TIME),
      u16(DOS_DATE),
      u32(checksum),
      u32(body.length),
      u32(raw.length),
      u16(name.length),
      u16(0), // extra length
      name,
      body,
    ]);
    locals.push(local);

    centrals.push(
      Buffer.concat([
        u32(0x02014b50),
        u16((3 << 8) | 20), // made by: unix, v2.0
        u16(20),
        u16(0x0800),
        u16(method),
        u16(DOS_TIME),
        u16(DOS_DATE),
        u32(checksum),
        u32(body.length),
        u32(raw.length),
        u16(name.length),
        u16(0), // extra
        u16(0), // comment
        u16(0), // disk start
        u16(0), // internal attrs
        u32((0o100644 << 16) >>> 0), // external attrs: -rw-r--r--
        u32(offset),
        name,
      ]),
    );
    offset += local.length;
  }

  const centralDir = Buffer.concat(centrals);
  const end = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(sorted.length),
    u16(sorted.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, centralDir, end]);
}
