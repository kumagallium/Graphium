// buildSavedForm の単体テスト（no-write-on-open の土台）
//
// 「除いた項目（modifiedAt・driveRevisionId）だけの違いは同じ」「それ以外の違いは
// 違う」「キー順序・undefined キーの違いに依らない」「配列の順序は意味を持つ」を
// 固定する。

import { describe, it, expect } from "vitest";
import { buildSavedForm, buildOpenedForm } from "./saved-form";
import type { GraphiumDocument } from "../../lib/document-types";
import { MAX_DOCUMENT_VERSION, stampDocumentVersion } from "../../lib/document-version";

function baseDoc(overrides: Partial<GraphiumDocument> = {}): GraphiumDocument {
  return {
    version: 6,
    title: "ノート",
    pages: [
      {
        id: "main",
        title: "ノート",
        blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "hello", styles: {} }] }],
        labels: { b1: "procedure" },
        provLinks: [],
        knowledgeLinks: [],
      },
    ],
    createdAt: "2026-09-25T00:00:00.000Z",
    modifiedAt: "2026-09-25T00:00:00.000Z",
    ...overrides,
  } as unknown as GraphiumDocument;
}

describe("buildSavedForm", () => {
  it("modifiedAt だけが違う doc は同じ形とみなす", () => {
    const a = baseDoc({ modifiedAt: "2026-09-25T00:00:00.000Z" });
    const b = baseDoc({ modifiedAt: "2026-09-29T12:34:56.000Z" });
    expect(buildSavedForm(a)).toBe(buildSavedForm(b));
  });

  it("documentProvenance.revisions[].driveRevisionId だけが違う doc は同じ形とみなす", () => {
    const provenanceOf = (driveRevisionId?: string) => ({
      revisions: [
        {
          id: "rev-1",
          savedAt: "2026-09-25T00:00:00.000Z",
          driveRevisionId,
          summary: {
            blocksAdded: 0,
            blocksRemoved: 0,
            blocksModified: 0,
            labelsChanged: [],
            provLinksAdded: 0,
            provLinksRemoved: 0,
            knowledgeLinksAdded: 0,
            knowledgeLinksRemoved: 0,
          },
          contentHash: "hash-1",
          wasGeneratedBy: "edit-1",
        },
      ],
      activities: [],
      agents: [],
    });
    const a = baseDoc({ documentProvenance: provenanceOf(undefined) as any });
    const b = baseDoc({ documentProvenance: provenanceOf("drive-rev-123") as any });
    expect(buildSavedForm(a)).toBe(buildSavedForm(b));
  });

  it("本文（blocks）が違う doc は違う形とみなす", () => {
    const a = baseDoc();
    const b = baseDoc({
      pages: [
        {
          id: "main",
          title: "ノート",
          blocks: [{ id: "b1", type: "paragraph", content: [{ type: "text", text: "changed", styles: {} }] }],
          labels: { b1: "procedure" },
          provLinks: [],
          knowledgeLinks: [],
        },
      ],
    });
    expect(buildSavedForm(a)).not.toBe(buildSavedForm(b));
  });

  it("ラベル・リンク・表の注釈・画像のラベル・配置・OCR・来歴・共有情報のどれが違っても違う形とみなす", () => {
    const a = baseDoc();
    const variants: Array<Partial<GraphiumDocument>> = [
      { pages: [{ ...a.pages[0], labels: { b1: "material" } }] },
      { pages: [{ ...a.pages[0], provLinks: [{ sourceBlockId: "b1", targetBlockId: "b2", type: "uses", layer: "prov" } as any] }] },
      { pages: [{ ...a.pages[0], tableMeta: { b1: { columnTypes: {} } } as any }] },
      { pages: [{ ...a.pages[0], mediaInlineLabels: { m1: "foo" } as any }] },
      { pages: [{ ...a.pages[0], blockAlignments: { b1: "center" } }] },
      { pages: [{ ...a.pages[0], mediaOcr: { m1: "ocr text" } as any }] },
      { sharedRef: { id: "s1", type: "note", sharedAt: "2026-09-25T00:00:00.000Z", hash: "h1" } },
      { noteContexts: ["eureco"] },
      { fullWidth: true },
      { paperSize: "a4" },
    ];
    for (const variant of variants) {
      const b = baseDoc(variant);
      expect(buildSavedForm(a)).not.toBe(buildSavedForm(b));
    }
  });

  it("キーの順序・undefined キーの有無は違いとみなさない", () => {
    const a: GraphiumDocument = {
      version: 6,
      title: "ノート",
      createdAt: "2026-09-25T00:00:00.000Z",
      modifiedAt: "2026-09-25T00:00:00.000Z",
      fullWidth: undefined,
      pages: [{ id: "main", title: "ノート", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] }],
    } as unknown as GraphiumDocument;
    const b: GraphiumDocument = {
      pages: [{ knowledgeLinks: [], provLinks: [], labels: {}, blocks: [], title: "ノート", id: "main" }],
      modifiedAt: "2026-09-25T00:00:00.000Z",
      title: "ノート",
      createdAt: "2026-09-25T00:00:00.000Z",
      version: 6,
    } as unknown as GraphiumDocument;
    expect(buildSavedForm(a)).toBe(buildSavedForm(b));
  });

  it("配列の順序は意味を持つのでそのまま比べる（chats の並びが違えば違う形）", () => {
    const a = baseDoc({ chats: [{ id: "c1" } as any, { id: "c2" } as any] });
    const b = baseDoc({ chats: [{ id: "c2" } as any, { id: "c1" } as any] });
    expect(buildSavedForm(a)).not.toBe(buildSavedForm(b));
  });
});

describe("buildSavedForm と、知らない欄の持ち越し（carryUnknownFields）", () => {
  // メインエディタは保存のたびにノートを組み立て直す。組み立てに無い欄（この版のアプリが知らない欄）が
  // 落ちると、読み込んだ形と違ってしまい、開いただけで「変わった」と判定されて書き換わる。
  // 持ち越したあとは、読み込んだ形と一致する（＝開いただけでは書かない）ことを固定する
  const loadedWithFuture = (): GraphiumDocument =>
    ({
      ...baseDoc(),
      futureField: { a: 1 },
      pages: [
        { ...baseDoc().pages[0], futurePageField: [1, 2] },
        { id: "p2", title: "2 枚目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] },
      ],
    }) as unknown as GraphiumDocument;

  it("持ち越さないと形が変わり、持ち越すと読み込んだ形と一致する", async () => {
    const { carryUnknownFields } = await import("../../lib/document-unknown-fields");
    const loaded = loadedWithFuture();
    // 組み立て直しただけ（知っている欄は読み込んだ値のまま、保存時刻だけ新しい）
    const rebuilt = baseDoc({ modifiedAt: "2026-12-03T09:00:00.000Z" });
    expect(buildSavedForm(rebuilt)).not.toBe(buildSavedForm(loaded));
    expect(buildSavedForm(carryUnknownFields(rebuilt, loaded))).toBe(buildSavedForm(loaded));
  });

  it("版の番号がこの版より新しいノートも、持ち越すと読み込んだ形と一致する（開いただけで番号を下げない）", async () => {
    const { carryUnknownFields } = await import("../../lib/document-unknown-fields");
    const loaded = { ...baseDoc(), version: MAX_DOCUMENT_VERSION + 1 } as unknown as GraphiumDocument;
    const rebuilt = baseDoc({ modifiedAt: "2026-12-03T09:00:00.000Z" });
    expect(rebuilt.version).not.toBe(MAX_DOCUMENT_VERSION + 1);
    expect(buildSavedForm(rebuilt)).not.toBe(buildSavedForm(loaded));
    expect(buildSavedForm(carryUnknownFields(rebuilt, loaded))).toBe(buildSavedForm(loaded));
  });

  it("知らない欄が無いノートでは、持ち越しても形は変わらない", async () => {
    const { carryUnknownFields } = await import("../../lib/document-unknown-fields");
    const rebuilt = baseDoc({ modifiedAt: "2026-12-03T09:00:00.000Z" });
    expect(carryUnknownFields(rebuilt, baseDoc())).toBe(rebuilt);
  });
});

// 保存の最後で番号を本文から付け直す（stampDocumentVersion）ので、比べる形も同じ番号にそろえる
describe("buildSavedForm と、書く番号の付け直し", () => {
  const boxChart = {
    id: "c1",
    type: "chart",
    props: { config: JSON.stringify({ chartType: "box", series: [] }) },
    children: [],
  };
  const withBox = (version: number) =>
    baseDoc({ version, pages: [{ ...baseDoc().pages[0], blocks: [boxChart] }] } as unknown as Partial<GraphiumDocument>);

  it("ファイルが 6 のまま 版 7 の形を含む文書と、それを 7 に付け直した文書は、同じ形になる", () => {
    const onDisk = withBox(6);
    const stamped = stampDocumentVersion(onDisk);
    expect(stamped.version).toBe(7);
    expect(buildSavedForm(onDisk)).toBe(buildSavedForm(stamped));
    // 7 のまま読み込んだ文書とも同じ形（開いただけで書かない）
    expect(buildSavedForm(withBox(7))).toBe(buildSavedForm(stamped));
  });

  it("buildOpenedForm も同じ（本文をエディタのものに差し替えても、番号は付け直した形で比べる）", () => {
    const blocks = [boxChart];
    expect(buildOpenedForm(withBox(6), blocks)).toBe(buildOpenedForm(withBox(7), blocks));
  });

  it("形を消した 7 の文書は、6 の文書と同じ形になる（番号は本文から計算する）", () => {
    expect(buildSavedForm(baseDoc({ version: 7 } as Partial<GraphiumDocument>))).toBe(buildSavedForm(baseDoc()));
  });

  it("ふつうのノートは前と同じ文字列（番号は 6 のまま）", () => {
    const form = buildSavedForm(baseDoc());
    expect(form).toContain("\"version\":6");
    expect(form).toBe(buildSavedForm(JSON.parse(JSON.stringify(baseDoc())) as GraphiumDocument));
  });
});

describe("buildOpenedForm", () => {
  // エディタが読み込んだ直後の本文（表を完全な形に直したもの、の代わり）
  const editorBlocks = [
    { id: "b1", type: "paragraph", props: { textColor: "default" }, content: [{ type: "text", text: "hello", styles: {} }], children: [] },
  ];

  it("本文だけをエディタのものに差し替えた形になる（ファイルの形とは違う）", () => {
    const opened = baseDoc();
    const form = buildOpenedForm(opened, editorBlocks);
    expect(form).not.toBe(buildSavedForm(opened));
    expect(form).toBe(
      buildSavedForm({ ...opened, pages: [{ ...opened.pages[0], blocks: editorBlocks as any }] }),
    );
  });

  it("本文以外（ラベル・題など）の違いは、これまでどおり違いとして出る", () => {
    const opened = baseDoc();
    const relabeled = { ...opened, pages: [{ ...opened.pages[0], labels: { b1: "result" } }] } as GraphiumDocument;
    expect(buildOpenedForm(relabeled, editorBlocks)).not.toBe(buildOpenedForm(opened, editorBlocks));
    expect(buildOpenedForm({ ...opened, title: "別の題" }, editorBlocks)).not.toBe(buildOpenedForm(opened, editorBlocks));
  });

  it("2 ページ目以降はそのまま残す", () => {
    const second = { id: "p2", title: "2 枚目", blocks: [], labels: {}, provLinks: [], knowledgeLinks: [] };
    const opened = baseDoc();
    const withSecond = { ...opened, pages: [...opened.pages, second] } as unknown as GraphiumDocument;
    expect(buildOpenedForm(withSecond, editorBlocks)).not.toBe(buildOpenedForm(opened, editorBlocks));
    expect(JSON.parse(buildOpenedForm(withSecond, editorBlocks)).pages[1].id).toBe("p2");
  });

  it("ページの無い doc はそのままの形", () => {
    const empty = { ...baseDoc(), pages: [] } as unknown as GraphiumDocument;
    expect(buildOpenedForm(empty, editorBlocks)).toBe(buildSavedForm(empty));
  });
});
