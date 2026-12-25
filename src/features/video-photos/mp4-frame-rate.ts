// MP4 / MOV の 1 秒あたりのコマ数を、ファイルの目次（moov）だけ読んで調べる。
// スローモーションの動画（120・240 fps）でも、コマ送りが 1 コマずつになるように使う

type Box = { type: string; start: number; end: number };

const typeAt = (v: DataView, o: number) =>
  String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

function* boxes(v: DataView, start: number, end: number): Generator<Box> {
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o);
    let head = 8;
    if (size === 1 && o + 16 <= end) {
      size = Number(v.getBigUint64(o + 8));
      head = 16;
    } else if (size === 0) size = end - o;
    if (size < head || o + size > end) return;
    yield { type: typeAt(v, o + 4), start: o + head, end: o + size };
    o += size;
  }
}

function find(v: DataView, box: Box, ...path: string[]): Box | null {
  let cur: Box | null = box;
  for (const type of path) {
    let next: Box | null = null;
    for (const b of boxes(v, cur.start, cur.end)) if (b.type === type) { next = b; break; }
    if (!next) return null;
    cur = next;
  }
  return cur;
}

async function readMoov(blob: Blob): Promise<DataView | null> {
  let o = 0;
  // 目次は先頭か末尾にある。中身（mdat）は読まずに飛ばす
  for (let i = 0; i < 64 && o + 8 <= blob.size; i++) {
    const v = new DataView(await blob.slice(o, o + 16).arrayBuffer());
    let size = v.getUint32(0);
    let head = 8;
    if (size === 1 && v.byteLength >= 16) {
      size = Number(v.getBigUint64(8));
      head = 16;
    } else if (size === 0) size = blob.size - o;
    if (size < head) return null;
    if (typeAt(v, 4) === "moov") {
      return size > 64_000_000 ? null : new DataView(await blob.slice(o + head, o + size).arrayBuffer());
    }
    o += size;
  }
  return null;
}

/** 分からなければ null（WebM など） */
export async function readFrameRate(blob: Blob): Promise<number | null> {
  try {
    const v = await readMoov(blob);
    if (!v) return null;
    for (const trak of boxes(v, 0, v.byteLength)) {
      if (trak.type !== "trak") continue;
      const hdlr = find(v, trak, "mdia", "hdlr");
      if (!hdlr || typeAt(v, hdlr.start + 8) !== "vide") continue;
      const mdhd = find(v, trak, "mdia", "mdhd");
      const stts = find(v, trak, "mdia", "minf", "stbl", "stts");
      if (!mdhd || !stts) return null;
      const timescale = v.getUint32(mdhd.start + (v.getUint8(mdhd.start) === 1 ? 20 : 12));
      let frames = 0;
      let ticks = 0;
      const n = v.getUint32(stts.start + 4);
      for (let i = 0; i < n; i++) {
        const c = v.getUint32(stts.start + 8 + i * 8);
        frames += c;
        ticks += c * v.getUint32(stts.start + 12 + i * 8);
      }
      const rate = ticks > 0 ? (frames * timescale) / ticks : 0;
      return rate >= 1 && rate <= 1000 ? rate : null;
    }
    return null;
  } catch {
    return null;
  }
}
