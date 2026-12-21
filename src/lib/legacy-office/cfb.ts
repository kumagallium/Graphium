// 旧形式の Office ファイル（.doc / .xls / .ppt）の入れ物を読む
//
// 旧形式はどれも「複合ファイル」（MS-CFB）で、1 つのファイルの中に小さなファイルシステムがある。
// 中のストリーム（"WordDocument"・"Workbook" など）を取り出すところまでをここで行う。
//
// 壊れたファイル・細工されたファイルが来る前提で書く:
// - セクタの鎖は「ファイルに入りうるセクタ数」までしかたどらない（輪になった鎖で止まらなくなるのを防ぐ）
// - 読む位置は必ずファイルの範囲内かを確かめる。外れたら CfbError を投げ、呼び出し側が「読めない」にする

/** 複合ファイルとして読めない（壊れている・途中で切れている） */
export class CfbError extends Error {}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
/** これ以上の番号は特別な意味（鎖の終わり・空きなど）で、セクタを指さない */
const MAX_REGULAR_SECTOR = 0xfffffffa;
const END_OF_CHAIN = 0xfffffffe;
const HEADER_SIZE = 512;
const DIR_ENTRY_SIZE = 128;
const MINI_SECTOR_SHIFT = 6;
/** 見るディレクトリの項目数の上限（ふつうの文書は数十。埋め込みの多い文書でも数千） */
const MAX_DIR_ENTRIES = 65_536;

/** 先頭が複合ファイルの印か */
export function isCompoundFile(bytes: Uint8Array): boolean {
  return bytes.length >= HEADER_SIZE && SIGNATURE.every((b, i) => bytes[i] === b);
}

type DirEntry = { name: string; type: number; left: number; right: number; child: number; start: number; size: number };

export type CompoundFile = {
  /** ルート直下にその名前のストリームがあるか（中身は読まない） */
  has: (name: string) => boolean;
  /** ルート直下のストリームを名前で取り出す（大文字・小文字は区別しない）。無ければ null */
  stream: (name: string) => Uint8Array | null;
};

export function readCompoundFile(bytes: Uint8Array): CompoundFile {
  if (!isCompoundFile(bytes)) throw new CfbError("not a compound file");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = view.getUint16(30, true);
  if (sectorShift !== 9 && sectorShift !== 12) throw new CfbError("bad sector size");
  const sectorSize = 1 << sectorShift;
  const sectorCount = Math.ceil((bytes.length - sectorSize) / sectorSize);
  const perSector = sectorSize / 4;

  /** セクタの先頭位置。末尾のセクタは途中で切れていることがあるので、長さは読む側で見る */
  const sectorOffset = (n: number): number => {
    if (n >= sectorCount) throw new CfbError("sector out of range");
    return (n + 1) * sectorSize;
  };
  const u32 = (offset: number): number => {
    if (offset + 4 > bytes.length) throw new CfbError("truncated");
    return view.getUint32(offset, true);
  };

  // FAT の置き場所: ヘッダーに 109 個、足りない分は DIFAT セクタの鎖
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = u32(76 + i * 4);
    if (n < MAX_REGULAR_SECTOR) fatSectors.push(n);
  }
  let difat = u32(68);
  for (let guard = 0; difat < MAX_REGULAR_SECTOR; guard++) {
    if (guard > sectorCount) throw new CfbError("DIFAT loop");
    const base = sectorOffset(difat);
    for (let i = 0; i < perSector - 1; i++) {
      const n = u32(base + i * 4);
      if (n < MAX_REGULAR_SECTOR) fatSectors.push(n);
    }
    difat = u32(base + (perSector - 1) * 4);
  }
  if (fatSectors.length > sectorCount) throw new CfbError("too many FAT sectors");

  const nextSector = (n: number): number => {
    const fatSector = fatSectors[Math.floor(n / perSector)];
    if (fatSector === undefined) throw new CfbError("FAT out of range");
    return u32(sectorOffset(fatSector) + (n % perSector) * 4);
  };

  /** セクタの鎖をつないで 1 本のバイト列にする。size を渡すとそこで切る */
  const readChain = (start: number, size?: number): Uint8Array => {
    const sectors: number[] = [];
    const needed = size === undefined ? Infinity : Math.ceil(size / sectorSize);
    for (let n = start; n < MAX_REGULAR_SECTOR && sectors.length < needed; n = nextSector(n)) {
      if (sectors.length >= sectorCount) throw new CfbError("sector loop");
      sectors.push(n);
    }
    const out = new Uint8Array(size === undefined ? sectors.length * sectorSize : Math.min(size, sectors.length * sectorSize));
    sectors.forEach((n, i) => {
      const at = i * sectorSize;
      const from = sectorOffset(n);
      out.set(bytes.subarray(from, Math.min(from + sectorSize, from + out.length - at)), at);
    });
    return out;
  };

  const dir = readChain(u32(48));
  const dirView = new DataView(dir.buffer);
  const entries: DirEntry[] = [];
  const dirCount = Math.min(Math.floor(dir.length / DIR_ENTRY_SIZE), MAX_DIR_ENTRIES);
  for (let i = 0; i < dirCount; i++) {
    const at = i * DIR_ENTRY_SIZE;
    const nameBytes = Math.min(dirView.getUint16(at + 64, true), 64);
    let name = "";
    for (let j = 0; j + 2 < nameBytes; j += 2) name += String.fromCharCode(dirView.getUint16(at + j, true));
    entries.push({
      name,
      type: dir[at + 66],
      left: dirView.getUint32(at + 68, true),
      right: dirView.getUint32(at + 72, true),
      child: dirView.getUint32(at + 76, true),
      start: dirView.getUint32(at + 116, true),
      // 4 GB を超える大きさは扱わない（下位 32 ビットだけ見る。v3 の上位はごみが入ることがある）
      size: dirView.getUint32(at + 120, true),
    });
  }
  const root = entries[0];
  if (!root || root.type !== 5) throw new CfbError("no root entry");

  // ルート直下だけを集める。埋め込まれた別の文書（同じ名前のストリームを持つ）を取り違えないため
  const top = new Map<string, DirEntry>();
  const seen = new Set<number>();
  const stack = [root.child];
  while (stack.length > 0) {
    const i = stack.pop()!;
    const e = entries[i];
    if (!e || seen.has(i)) continue;
    seen.add(i);
    if (e.type === 2) top.set(e.name.toLowerCase(), e);
    stack.push(e.left, e.right);
  }

  const miniCutoff = u32(56);
  let mini: { fat: Uint8Array; data: Uint8Array } | null = null;
  const readMiniStream = (start: number, size: number): Uint8Array => {
    mini ??= { fat: readChain(u32(60)), data: readChain(root.start, root.size) };
    const { fat, data } = mini;
    const fatView = new DataView(fat.buffer);
    const out = new Uint8Array(Math.min(size, data.length));
    let at = 0;
    for (let n = start; at < out.length; ) {
      if (n >= END_OF_CHAIN) break;
      const from = n << MINI_SECTOR_SHIFT >>> 0;
      if (from >= data.length || n * 4 + 4 > fat.length) throw new CfbError("mini sector out of range");
      const piece = data.subarray(from, Math.min(from + 64, from + out.length - at));
      out.set(piece, at);
      // 必ず 64 バイトずつ進むので、輪になった鎖でも out の長さで止まる
      at += 64;
      n = fatView.getUint32(n * 4, true);
    }
    return out;
  };

  return {
    has: (name) => top.has(name.toLowerCase()),
    stream: (name) => {
      const e = top.get(name.toLowerCase());
      if (!e) return null;
      return e.size < miniCutoff ? readMiniStream(e.start, e.size) : readChain(e.start, e.size);
    },
  };
}
