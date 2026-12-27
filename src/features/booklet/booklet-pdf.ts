// 写真（JPEG）を 1 ページずつ入れた PDF を作る・読み戻す。
// 写真は圧縮し直さず、JPEG のまま入れる。続きを足すときも、前のページの中身は 1 バイトも変えない。
// 読み戻せるのは、ここで作った PDF だけ（先頭の印で見分ける）。ほかのアプリが保存し直した PDF は印が消えるので断る。

export type JpegPage = { blob: Blob; width: number; height: number; gray?: boolean };

const MARKER = "%GraphiumBooklet1\n";
const HEADER = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n" + MARKER;
/** 長い辺を A4 の縦と同じ 842pt にする */
const LONG_EDGE = 842;
const XREF_LINE = 20;

const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = async (blob: Blob) => new TextDecoder("latin1").decode(await blob.arrayBuffer());

/** JPEG の大きさと色の数を、中の見出しから読む */
export async function readJpegPage(blob: Blob): Promise<JpegPage> {
  const bytes = new DataView(await blob.arrayBuffer());
  if (bytes.byteLength < 4 || bytes.getUint16(0) !== 0xffd8) throw new Error("JPEG ではありません");
  let at = 2;
  while (at + 9 < bytes.byteLength) {
    if (bytes.getUint8(at) !== 0xff) break;
    const marker = bytes.getUint8(at + 1);
    if (marker === 0xff) { at += 1; continue; }
    // SOF0〜SOF15（DHT・JPG・DAC を除く）に大きさがある
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      const components = bytes.getUint8(at + 9);
      if (components !== 1 && components !== 3) throw new Error(`色の数が ${components} の JPEG は入れられません`);
      return { blob, height: bytes.getUint16(at + 5), width: bytes.getUint16(at + 7), ...(components === 1 ? { gray: true } : {}) };
    }
    at += 2 + bytes.getUint16(at + 2);
  }
  throw new Error("JPEG の大きさを読めません");
}

/** ページの順に並べた写真から PDF を作る */
export function buildBookletPdf(pages: JpegPage[]): Blob {
  if (pages.length === 0) throw new Error("ページがありません");
  const parts: BlobPart[] = [];
  const offsets: number[] = [];
  let length = 0;
  const write = (part: string | Blob) => {
    const data = typeof part === "string" ? latin1(part) : part;
    parts.push(data);
    length += typeof data === "object" && "size" in data ? data.size : data.byteLength;
  };
  const object = (body: () => void) => {
    offsets.push(length);
    write(`${offsets.length} 0 obj\n`);
    body();
    write("\nendobj\n");
  };

  write(HEADER);
  object(() => write("<</Type/Catalog/Pages 2 0 R>>"));
  object(() => write(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ")}]>>`));
  pages.forEach((page, i) => {
    const scale = LONG_EDGE / Math.max(page.width, page.height);
    const w = (page.width * scale).toFixed(2);
    const h = (page.height * scale).toFixed(2);
    const content = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`;
    const id = 3 + i * 3;
    object(() => write(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</I ${id + 1} 0 R>>>>/Contents ${id + 2} 0 R>>`));
    object(() => {
      write(`<</Type/XObject/Subtype/Image/Width ${page.width}/Height ${page.height}/ColorSpace/Device${page.gray ? "Gray" : "RGB"}/BitsPerComponent 8/Filter/DCTDecode/Length ${page.blob.size}>>\nstream\n`);
      write(page.blob);
      write("\nendstream");
    });
    object(() => write(`<</Length ${content.length}>>\nstream\n${content}\nendstream`));
  });
  const xref = length;
  write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) write(`${String(offset).padStart(10, "0")} 00000 n \n`);
  write(`trailer\n<</Size ${offsets.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: "application/pdf" });
}

/** ここで作った PDF から、ページの写真をそのまま取り出す。違う PDF・壊れた PDF なら投げる */
export async function readBookletPdf(pdf: Blob): Promise<JpegPage[]> {
  const head = new Uint8Array(await pdf.slice(0, HEADER.length).arrayBuffer());
  const expected = latin1(HEADER);
  if (head.length !== expected.length || head.some((b, i) => b !== expected[i])) throw new Error("Graphium で綴じた PDF ではありません");
  const tail = await text(pdf.slice(Math.max(0, pdf.size - 64)));
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(tail)?.[1] ?? NaN);
  if (!(start > 0 && start < pdf.size)) throw new Error("PDF の終わりが壊れています");
  const table = await text(pdf.slice(start));
  const header = /^xref\n0 (\d+)\n/.exec(table);
  const objects = Number(header?.[1] ?? 0) - 1;
  const count = (objects - 2) / 3;
  if (!header || !Number.isInteger(count) || count < 1) throw new Error("PDF の目次が壊れています");
  const offsetOf = (id: number) => Number(table.slice(header[0].length + id * XREF_LINE, header[0].length + id * XREF_LINE + 10));
  const pages: JpegPage[] = [];
  for (let i = 0; i < count; i++) {
    const at = offsetOf(4 + i * 3);
    const dict = await text(pdf.slice(at, at + 400));
    const m = /^\d+ 0 obj\n<<\/Type\/XObject\/Subtype\/Image\/Width (\d+)\/Height (\d+)\/ColorSpace\/Device(RGB|Gray)\/BitsPerComponent 8\/Filter\/DCTDecode\/Length (\d+)>>\nstream\n/.exec(dict);
    if (!m) throw new Error(`${i + 1} ページ目を読めません`);
    const from = at + m[0].length;
    const size = Number(m[4]);
    if (from + size > start) throw new Error(`${i + 1} ページ目が途中で切れています`);
    pages.push({ blob: pdf.slice(from, from + size, "image/jpeg"), width: Number(m[1]), height: Number(m[2]), ...(m[3] === "Gray" ? { gray: true } : {}) });
  }
  return pages;
}
