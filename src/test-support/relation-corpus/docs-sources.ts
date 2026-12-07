// 見本: 出どころ（sourceUrl・sourcePdfFileId など）と素材の使用

import {
  docOf,
  entry,
  mediaBlock,
  para,
  rowCell,
  step,
  tableBlock,
  txt,
  type CorpusDoc,
} from "./builders";

const T = "2026-02-20T08:00:00.000Z";

function fromSource(id: string, title: string, over: Parameters<typeof docOf>[2]): CorpusDoc {
  return entry(id, docOf(title, [para(`p-${id}`, txt(`${title}の要約`))], { kind: "note", ...over }));
}

/** 出どころごとに 1 件ずつ */
function originDocs(): CorpusDoc[] {
  return [
    fromSource("origin-url", "パンの記事のノート", {
      sourceUrl: "https://example.com/article",
      sourceTitle: "家庭で焼くパン",
      sourceFetchedAt: T,
    }),
    fromSource("origin-pdf", "パンの本のノート", { sourcePdfFileId: "file-pdf-1", sourcePdfName: "パンの本.pdf" }),
    fromSource("origin-document", "手順書のノート", {
      sourceDocumentFileId: "file-doc-1",
      sourceDocumentName: "手順書.docx",
    }),
    fromSource("origin-text", "原文テキストのノート", {
      sourceUrl: "https://example.com/text-page",
      sourceTextFileId: "file-txt-1",
    }),
    fromSource("origin-tpl-shared", "共有の雛形から作ったノート", {
      templateFrom: { sharedId: "shared-tpl-1", hash: "hash-tpl-1", title: "仕込みの雛形", usedAt: T },
    }),
    fromSource("origin-tpl-user", "個人の雛形から作ったノート", {
      templateFrom: { userTemplateId: "user-tpl-1", title: "自分の雛形", usedAt: T },
    }),
    fromSource("origin-tpl-official", "組み込みの雛形から作ったノート", {
      templateFrom: { officialTemplateId: "plan", title: "計画", usedAt: T },
    }),
    fromSource("origin-fork", "共有ノートの写し", {
      forkedFrom: { sharedId: "shared-note-7", hash: "hash-note-7", authorName: "作者A", authorEmail: "a@example.com", forkedAt: T },
    }),
    fromSource("origin-import", "取り込んだファイルのノート", {
      importSource: { path: "recipes/bread.md", contentHash: "sha256:aaaa1111", importedAt: T },
    }),
    fromSource("origin-shared", "共有したノート", {
      sharedRef: { id: "shared-note-1", type: "note", sharedAt: T, hash: "hash-share-1", bodyHash: "body-hash-1" },
    }),
    // 出どころが全部そろったノート（同じ (kind, id) の重複も含む）
    fromSource("origin-multi", "出どころが多いノート", {
      sourceUrl: "https://example.com/multi",
      sourceTitle: "いろいろな出どころ",
      sourcePdfFileId: "file-pdf-1",
      sourceDocumentFileId: "file-doc-1",
      sourceTextFileId: "file-txt-1",
      derivedFromNoteId: "note-a",
      derivedFromBlockId: "p-note-a",
      templateFrom: { sharedId: "shared-tpl-1", hash: "hash-tpl-1", title: "仕込みの雛形", usedAt: T },
      forkedFrom: { sharedId: "shared-fork-1", hash: "hash-fork-1", authorName: "作者A", authorEmail: "a@example.com", forkedAt: T },
      importSource: { path: "recipes/multi.md", contentHash: "sha256:bbbb2222", importedAt: T },
      sharedRef: { id: "shared-note-2", type: "proposal", sharedAt: T, hash: "hash-share-2" },
    }),
  ];
}

const dataSource = (fileId: string, fileName: string, derivation?: Record<string, unknown>) => ({
  kind: "delimited-file",
  fileName,
  fileId,
  importedAt: T,
  options: { headerRow: 1, endRow: 20, delimiter: "comma", collapseConsecutive: false },
  ...(derivation ? { derivation } : {}),
});

/** 素材を使うブロックをひととおり持つノート */
function mediaBlocks(): CorpusDoc {
  const doc = docOf(
    "素材の使い方の見本",
    [
      mediaBlock("m-img", "image", { url: "media-server://file-img-1", name: "生地.png" }),
      mediaBlock("m-vid", "video", { url: "media-server://file-vid-1", name: "こねる.mp4" }),
      mediaBlock("m-aud", "audio", { url: "media-server://file-aud-1", name: "音声メモ.m4a" }),
      mediaBlock("m-pdf", "pdf", { url: "media-server://file-pdf-1", name: "パンの本.pdf" }),
      mediaBlock("m-file", "file", { url: "file-media://file-doc-1", name: "手順書.docx" }),
      mediaBlock("m-bookmark", "bookmark", { url: "https://example.com/article", title: "家庭で焼くパン" }),
      para("p-link", txt("参考: "), { type: "link", href: "https://example.com/link-only", content: [txt("リンクだけの記事")] }),
      // 表のセルの中のリンク・インライン画像
      tableBlock("m-table", [
        ["名前", "写真"],
        [rowCell("A", "row_ma"), [{ type: "inlineImage", props: { fileId: "file-img-3", name: "断面.png" } }]],
        [rowCell("B", "row_mb"), [{ type: "link", href: "https://example.com/in-table", content: [txt("表の中のリンク")] }]],
      ]),
      para("p-inline", txt("本文の中の画像: "), { type: "inlineImage", props: { fileId: "file-img-5", name: "焼き色.png" } }),
      mediaBlock("m-data", "dataTable", {
        source: JSON.stringify(dataSource("file-csv-1", "焼成温度.csv", { kind: "filter", fromFileId: "file-csv-0", fromFileName: "全温度.csv" })),
      }),
      mediaBlock("m-meeting", "meetingTranscript", {
        fileId: "file-aud-2",
        memoNoteIds: JSON.stringify(["note-a"]),
        minutesNoteId: "note-b",
      }),
      mediaBlock("m-chart", "chart", {
        config: JSON.stringify({
          assetSources: [
            {
              fileId: "file-csv-2",
              fileName: "発酵の記録.csv",
              options: { headerRow: 1, endRow: 10, delimiter: "comma", collapseConsecutive: false },
            },
          ],
        }),
        sourceBlockId: "",
      }),
      mediaBlock("m-mcp", "mcpApp", { server: "viz", tool: "plot", resourceUri: "ui://viz/plot", snapshotFileId: "file-img-4", htmlFileId: "file-html-1" }),
      mediaBlock("m-cite", "sharedCitation", {
        sharedId: "shared-note-9",
        citedHash: "hash-9",
        entryType: "note",
        citedAt: T,
        cachedTitle: "共有された手順",
        cachedAuthor: "作者A",
        cachedUpdatedAt: T,
        citedVersion: 1,
      }),
    ],
    { kind: "note" },
    {
      tableMeta: {
        "m-table": {
          caption: "写真の表",
          source: dataSource("file-csv-3", "写真の一覧.csv", { kind: "filter", fromFileId: "file-csv-4", fromFileName: "元の一覧.csv" }) as never,
        },
      },
    },
  );
  return entry("media-blocks", doc);
}

/** 取り込み元を持つ表を step の中に置いたノート（表の Collection・取り込み元の Entity が出る分岐） */
function stepTableSource(): CorpusDoc {
  const mat = tableBlock("tbl-ingredients", [
    ["名前", "量"],
    [rowCell("強力粉", "row_i_flour"), "300g"],
    [rowCell("水", "row_i_water"), "200g"],
  ]);
  const out = tableBlock("tbl-outputs", [
    ["名前", "重さ"],
    [rowCell("生地", "row_o_dough"), "480g"],
  ]);
  const params = tableBlock("tbl-params", [
    ["温度", "時間"],
    ["25℃", "10分"],
  ]);
  const doc = docOf(
    "表の取り込み元の見本",
    [step("s-tbl", "計量してこねる", [mat, out, params])],
    { kind: "note" },
    {
      labels: { "tbl-ingredients": "material", "tbl-outputs": "output", "tbl-params": "attribute" },
      tableMeta: {
        // 取り込み元（素材つき）と、絞り込みの来歴
        "tbl-ingredients": {
          caption: "材料表",
          source: {
            ...dataSource("file-csv-3", "配合.csv", { kind: "filter", fromFileId: "file-csv-4", fromFileName: "全配合.csv" }),
            meta: [{ key: "装置", value: "はかり" }],
            options: { headerRow: 1, endRow: 3, delimiter: "custom", customDelimiter: ";", collapseConsecutive: false },
          } as never,
        },
        // 名前だけ（取り込み元なし）
        "tbl-outputs": { caption: "出来上がり" },
        // 名前だけ・行が Entity にならない表（段階の親に名前を残す分岐）
        "tbl-params": { caption: "条件表" },
      },
    },
  );
  return entry("step-table-source", doc);
}

/** conversation: の素材を citedAssetFileIds だけで持つノート（knowledgeLinks にも derivedFromNotes にも無い） */
function citedConversation(): CorpusDoc {
  return fromSource("cited-conversation", "会話を引用したノート", { citedAssetFileIds: ["conv-claude-code-sess1"] });
}

/** 共有エントリを引用・fork・雛形にしたノート（共有の逆引き。自分自身を引用する行も） */
function citesShared(): CorpusDoc {
  const doc = docOf(
    "共有を引用したノート",
    [
      mediaBlock("c-1", "sharedCitation", { sharedId: "shared-of-media-blocks", citedHash: "h", entryType: "note", citedAt: T, cachedTitle: "素材の使い方の見本" }),
      mediaBlock("c-2", "sharedCitation", { sharedId: "shared-of-cites-shared", citedHash: "h", entryType: "note", citedAt: T, cachedTitle: "自分" }),
      mediaBlock("c-3", "sharedCitation", { sharedId: "shared-of-media-blocks", citedHash: "h", entryType: "note", citedAt: T, cachedTitle: "同じ引用" }),
    ],
    {
      kind: "note",
      forkedFrom: { sharedId: "shared-of-origin-pdf", hash: "h", authorName: "作者A", authorEmail: "a@example.com", forkedAt: T },
      templateFrom: { sharedId: "shared-of-origin-fork", hash: "h", title: "雛形", usedAt: T },
    },
  );
  return entry("cites-shared", doc);
}

export function sourceDocs(): CorpusDoc[] {
  return [...originDocs(), mediaBlocks(), stepTableSource(), citedConversation(), citesShared()];
}
