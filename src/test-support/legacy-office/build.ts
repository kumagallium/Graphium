// 旧形式の Office ファイルを、テストのために 1 バイトずつ組む道具。
// 手元のアプリでは作れない形（Shift_JIS の Excel 95、上書き保存で古いスライドが残った .ppt など）に使う

const u16 = (n: number) => [n & 255, (n >>> 8) & 255];
const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];
const wide = (s: string) => Array.from({ length: s.length }, (_, i) => u16(s.charCodeAt(i))).flat();

const FREE = 0xffffffff;
const END = 0xfffffffe;
const FAT = 0xfffffffd;

/** ストリームをルート直下に並べた複合ファイルを作る。小さいストリームも、ふつうのセクタに置く */
export function buildCompoundFile(streams: Record<string, number[]>): Uint8Array {
  const names = Object.keys(streams);
  // 先頭に FAT のセクタ、次にディレクトリ、そのあとに中身を置く
  const dataSectors = names.reduce((n, name) => n + Math.ceil(Math.max(4096, streams[name].length) / 512), 0);
  const fatSectors = Math.ceil((dataSectors + 1) / 127);
  const fat: number[] = [...Array(fatSectors).fill(FAT), END];
  const sectors: number[][] = [];
  const starts: number[] = [];
  const sizes: number[] = [];
  for (const name of names) {
    // 4,096 バイト未満は小さいストリーム用の置き場に入る決まりなので、0 で埋めて大きくする
    const data = [...streams[name], ...Array(Math.max(0, 4096 - streams[name].length)).fill(0)];
    const count = Math.ceil(data.length / 512);
    starts.push(fat.length);
    sizes.push(data.length);
    for (let i = 0; i < count; i++) {
      const piece = data.slice(i * 512, (i + 1) * 512);
      sectors.push([...piece, ...Array(512 - piece.length).fill(0)]);
      fat.push(i === count - 1 ? END : fat.length + 1);
    }
  }
  if (fatSectors > 109 || names.length > 3) throw new Error("テスト用の大きさを超えた");
  const entry = (name: string, type: number, right: number, child: number, start: number, size: number) => [
    ...wide(name),
    ...Array(64 - name.length * 2).fill(0),
    ...u16(name.length * 2 + 2),
    type,
    1,
    ...u32(FREE),
    ...u32(right),
    ...u32(child),
    ...Array(36).fill(0),
    ...u32(start),
    ...u32(size),
    ...u32(0),
  ];
  const dir = [
    ...entry("Root Entry", 5, FREE, 1, END, 0),
    ...names.flatMap((n, i) => entry(n, 2, i + 1 < names.length ? i + 2 : FREE, FREE, starts[i], sizes[i])),
  ];
  while (dir.length < 512) dir.push(...entry("", 0, FREE, FREE, 0, 0));
  const header = [
    ...[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
    ...Array(16).fill(0),
    ...u16(0x3e),
    ...u16(3),
    ...u16(0xfffe),
    ...u16(9),
    ...u16(6),
    ...Array(10).fill(0),
    ...u32(fatSectors),
    ...u32(fatSectors), // ディレクトリの始まり
    ...u32(0),
    ...u32(4096),
    ...u32(END),
    ...u32(0),
    ...u32(END),
    ...u32(0),
    // FAT の置き場所
    ...Array.from({ length: 109 }, (_, i) => u32(i < fatSectors ? i : FREE)).flat(),
  ];
  const fatBytes = [...fat, ...Array(fatSectors * 128 - fat.length).fill(FREE)].flatMap(u32);
  return new Uint8Array([header, fatBytes, dir, ...sectors].flat());
}

/** Excel の記録 1 つ */
export const biff = (type: number, ...data: number[]): number[] => [...u16(type), ...u16(data.length), ...data];

/** シート 1 枚のブック。globals はブック全体の記録、cells はシートの記録、sheetName はシート名のバイト列 */
export function buildWorkbook(version: 0x0500 | 0x0600, globals: number[], sheetName: number[], cells: number[]): Uint8Array {
  const bof = (kind: number) => biff(0x0809, ...u16(version), ...u16(kind), ...u16(0x0dbb), ...u16(0x07cc), ...(version === 0x0600 ? Array(8).fill(0) : []));
  const eof = biff(0x000a);
  const sheet = (at: number) =>
    biff(0x0085, ...u32(at), 0, 0, sheetName.length, ...(version === 0x0600 ? [0] : []), ...sheetName);
  const head = [...bof(5), ...globals];
  const at = head.length + sheet(0).length + eof.length;
  return buildCompoundFile({
    [version === 0x0600 ? "Workbook" : "Book"]: [...head, ...sheet(at), ...eof, ...bof(0x10), ...cells, ...eof],
  });
}

/** PowerPoint の記録 1 つ */
export const pptRecord = (type: number, instance: number, data: number[], container = false): number[] => [
  ...u16((instance << 4) | (container ? 0x0f : 0)),
  ...u16(type),
  ...u32(data.length),
  ...data,
];

export const pptText = (s: string) => pptRecord(4000, 0, wide(s));

const slide = (text: string) => pptRecord(1006, 0, pptRecord(1036, 0, pptText(text), true), true);
const slideList = (instance: number, items: { id: number; outline: string }[]) =>
  pptRecord(4080, instance, items.flatMap((s) => [...pptRecord(1011, 0, [...u32(s.id), ...Array(16).fill(0)]), ...pptText(s.outline)]), true);

/**
 * 2 回保存した .ppt。1 回目は「古い」スライドだけ、2 回目で「新しい」に差し替えて 2 枚目を足した形。
 * 1 回目の記録もファイルに残っている（PowerPoint の高速保存と同じ）
 */
export function buildTwiceSavedPpt(options: { encrypted?: boolean; brokenDirectory?: boolean } = {}): Uint8Array {
  const doc: number[] = [];
  const add = (record: number[]) => {
    const at = doc.length;
    doc.push(...record);
    return at;
  };
  const save = (previous: number, places: [number, number][]) => {
    const directory = add(pptRecord(6002, 0, places.flatMap(([id, at]) => [...u32((1 << 20) | id), ...u32(at)])));
    return add(
      pptRecord(4085, 0, [...u32(0), ...u32(0), ...u32(previous), ...u32(options.brokenDirectory ? 7 : directory), ...u32(1), ...Array(8).fill(0)]),
    );
  };
  const document1 = add(pptRecord(1000, 1, [...slideList(1, [{ id: 9, outline: "マスターの見本" }]), ...slideList(0, [{ id: 2, outline: "古い題" }])], true));
  const slide1 = add(slide("古い本文"));
  const first = save(0, [[1, document1], [2, slide1]]);
  const document2 = add(pptRecord(1000, 1, slideList(0, [{ id: 3, outline: "追加した題" }, { id: 2, outline: "新しい題" }]), true));
  const slide2 = add(slide("新しい本文\r髙温で焼く"));
  const slide3 = add(slide("追加した本文"));
  const last = save(first, [[1, document2], [2, slide2], [3, slide3]]);
  return buildCompoundFile({
    "PowerPoint Document": doc,
    "Current User": [...u16(0), ...u16(4086), ...u32(20), ...u32(20), ...u32(options.encrypted ? 0xf3d1c4df : 0xe391c05f), ...u32(last), ...u32(0)],
  });
}

export const bytesOf = { u16, u32, wide };
