// export-docx.ts（入口）のユニットテスト

import { describe, it, expect, vi, beforeEach } from "vitest";

const downloadBlob = vi.fn();
vi.mock("../../lib/download-file", () => ({ downloadBlob: (...a: unknown[]) => downloadBlob(...a) }));

import { exportNoteToDocx, buildNoteDocxBlob, DOCX_MIME, bytesToDocxImage, defaultLoadMedia } from "./export-docx";
import { sanitizeFilename } from "../markdown-export/filenames";
import { unzipSync, strFromU8 } from "fflate";
import { primeAssetText } from "../data-import/asset-text";
import { serializeDataTableSource } from "../../blocks/data-table/model";

const blocks = [{ type: "paragraph", content: [{ type: "text", text: "本文", styles: {} }], children: [] }];

describe("exportNoteToDocx", () => {
  beforeEach(() => downloadBlob.mockReset());

  it("ファイル名は sanitizeFilename(題) + .docx で、MIME は Word のもの", async () => {
    downloadBlob.mockResolvedValue(true);
    const title = 'A/B: "題"?';
    expect(await exportNoteToDocx({ title, blocks })).toBe(true);
    const [blob, name] = downloadBlob.mock.calls[0];
    expect(name).toBe(`${sanitizeFilename(title)}.docx`);
    expect((blob as Blob).type).toBe(DOCX_MIME);
    // 保存先は Word の書き出しの種類として覚える
    expect(downloadBlob.mock.calls[0][2]).toEqual({ rememberKey: "word" });
  });

  it("保存がキャンセルされたら false", async () => {
    downloadBlob.mockResolvedValue(false);
    expect(await exportNoteToDocx({ title: "t", blocks })).toBe(false);
  });
});

describe("画像の既定の読み込み", () => {
  it("外部 URL は取りに行かず null", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await defaultLoadMedia("https://example.com/a.png")).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("data:image/png は復号して縦横を読む", async () => {
    const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const img = await defaultLoadMedia(`data:image/png;base64,${b64}`);
    expect(img).toMatchObject({ type: "png", width: 1, height: 1 });
  });

  it("読めないバイト列は例外にせず null", async () => {
    expect(await bytesToDocxImage(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(await bytesToDocxImage(undefined)).toBeNull();
  });
});

describe("buildNoteDocxBlob", () => {
  it("題が空でも作れる", async () => {
    const blob = await buildNoteDocxBlob({ title: "", blocks: [] });
    expect(blob.size).toBeGreaterThan(0);
  });
});

describe("データ表に計算で足した列", () => {
  it("Word の表に入る（ステップなどの子ブロックの中でも）", async () => {
    primeAssetText("asset-calc", "temp,rho\n300,2\n400,4");
    const source = serializeDataTableSource({
      kind: "delimited-file",
      fileName: "rho.csv",
      fileId: "asset-calc",
      importedAt: "2026-12-25T00:00:00.000Z",
      options: { headerRow: 1, endRow: 3, delimiter: "comma", collapseConsecutive: false },
    });
    const dataTable = { id: "dt", type: "dataTable", props: { source }, children: [] };
    const blob = await buildNoteDocxBlob({
      title: "題",
      blocks: [{ ...blocks[0], children: [dataTable] }],
      calcWritebacks: { calc: [{ tableBlockId: "dt", column: "sigma", texts: ["0.5", "0.25"] }] },
    });
    const xml = strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))["word/document.xml"]);
    const cells = [...xml.matchAll(/<w:tc>.*?<\/w:tc>/gs)].map((m) => m[0].replace(/<[^>]+>/g, ""));
    expect(cells).toEqual(["temp", "rho", "sigma", "300", "2", "0.5", "400", "4", "0.25"]);
  });
});

describe("題の下のノートの日付", () => {
  const documentXml = async (blob: Blob) =>
    strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))["word/document.xml"]);

  it("渡した日付の 1 行が入る。渡さなければ入らない", async () => {
    const withDate = await documentXml(await buildNoteDocxBlob({ title: "題", dateLine: "作成 2026-12-16", blocks }));
    expect(withDate).toContain("作成 2026-12-16");
    expect(withDate.indexOf("作成 2026-12-16")).toBeLessThan(withDate.indexOf("本文"));
    const without = await documentXml(await buildNoteDocxBlob({ title: "題", blocks }));
    expect(without).not.toContain("作成");
  });
});

/** 縦横 40x20 と向き（EXIF）だけを持つ最小の JPEG。orientation が null なら EXIF なし */
function jpeg(orientation: number | null, le = false): Uint8Array {
  const n16 = (v: number) => (le ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const n32 = (v: number) => (le ? [...n16(v & 65535), ...n16(v >>> 16)] : [...n16(v >>> 16), ...n16(v & 65535)]);
  const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...n16(42), ...n32(8), ...n16(1),
    ...n16(0x0112), ...n16(3), ...n32(1), ...n16(orientation ?? 1), 0, 0, ...n32(0)];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  const app1 = orientation === null ? [] : [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body];
  return new Uint8Array([0xff, 0xd8, ...app1, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 40, 1, 1, 0x11, 0, 0xff, 0xd9]);
}

describe("向きつきの JPEG", () => {
  it("向き 1・EXIF なしは 1 バイトも変えない", async () => {
    for (const bytes of [jpeg(1), jpeg(null)]) {
      const img = await bytesToDocxImage(bytes);
      expect(img).toEqual({ data: bytes, type: "jpg", width: 40, height: 20 });
      expect(img!.data).toBe(bytes);
    }
  });

  it("焼き直せない環境では、枠の縦横を向きに合わせる", async () => {
    for (const o of [5, 6, 7, 8]) {
      expect(await bytesToDocxImage(jpeg(o, o % 2 === 0))).toMatchObject({ width: 20, height: 40 });
    }
    for (const o of [2, 3, 4]) {
      expect(await bytesToDocxImage(jpeg(o))).toMatchObject({ width: 40, height: 20 });
    }
  });

  it("canvas が使えれば、向きを反映した JPEG に焼き直す", async () => {
    const baked = jpeg(null);
    const drawn: number[][] = [];
    vi.stubGlobal("Image", class {
      naturalWidth = 20;
      naturalHeight = 40;
      onload?: () => void;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    });
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => ({ drawImage: () => drawn.push([canvas.width, canvas.height]) }),
          toBlob: (cb: (b: Blob) => void) => cb(new Blob([baked as BlobPart])),
        };
        return canvas;
      },
    });
    try {
      const img = await bytesToDocxImage(jpeg(6));
      expect(drawn).toEqual([[20, 40]]);
      expect(img).toMatchObject({ type: "jpg", width: 20, height: 40 });
      expect(img!.data).toEqual(baked);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("向きつきの JPEG への注釈", () => {
  it("向きを合わせた縦横で合成する", async () => {
    const compose = vi.fn(async () => null);
    await buildNoteDocxBlob({
      title: "t",
      blocks: [{ id: "i1", type: "image", props: { url: "u" }, children: [] }],
      loadMedia: () => bytesToDocxImage(jpeg(6)),
      imageAnnotations: { i1: [{ id: "a", kind: "text", color: "black", x: 0.1, y: 0.1, text: "x", size: "m" }] },
      composeAnnotatedImage: compose,
    });
    expect(compose.mock.calls[0]).toMatchObject([{ width: 20, height: 40 }, expect.anything()]);
  });
});
