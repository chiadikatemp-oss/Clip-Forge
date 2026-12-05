/** Minimal STORE-only zip writer — no dependencies, enough for text + MP4s. */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export type ZipEntry = { name: string; data: Uint8Array | Blob | string };

export async function zip(entries: ZipEntry[]): Promise<Blob> {
  const enc = new TextEncoder();
  const files: { name: Uint8Array; bytes: Uint8Array; crc: number }[] = [];
  for (const e of entries) {
    const bytes =
      typeof e.data === "string"
        ? enc.encode(e.data)
        : e.data instanceof Blob
          ? new Uint8Array(await e.data.arrayBuffer())
          : e.data;
    files.push({ name: enc.encode(e.name), bytes, crc: crc32(bytes) });
  }
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const dt = new Date();
  const dosTime = ((dt.getHours() << 11) | (dt.getMinutes() << 5) | (dt.getSeconds() / 2)) & 0xffff;
  const dosDate = (((dt.getFullYear() - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate()) & 0xffff;

  const u16 = (v: number) => [v & 0xff, (v >> 8) & 0xff];
  const u32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

  for (const f of files) {
    const local = new Uint8Array([
      0x50, 0x4b, 0x03, 0x04, ...u16(20), ...u16(0), ...u16(0), ...u16(dosTime), ...u16(dosDate),
      ...u32(f.crc), ...u32(f.bytes.length), ...u32(f.bytes.length), ...u16(f.name.length), ...u16(0),
    ]);
    chunks.push(local, f.name, f.bytes);
    central.push(
      new Uint8Array([
        0x50, 0x4b, 0x01, 0x02, ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(dosTime), ...u16(dosDate),
        ...u32(f.crc), ...u32(f.bytes.length), ...u32(f.bytes.length), ...u16(f.name.length), ...u16(0), ...u16(0),
        ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
      ]),
      f.name,
    );
    offset += local.length + f.name.length + f.bytes.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array([
    0x50, 0x4b, 0x05, 0x06, ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(centralSize), ...u32(offset), ...u16(0),
  ]);
  const parts: BlobPart[] = [...chunks, ...central, end].map((c) => c.slice().buffer as ArrayBuffer);
  return new Blob(parts, { type: "application/zip" });
}
