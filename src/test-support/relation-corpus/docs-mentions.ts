// 見本: @ のあるノート（ふつうのノート・ナレッジ・素材・表のセル・ゴミ箱・索引に無いノート）

import { docOf, entry, mention, para, refLink, rowCell, tableBlock, txt, type CorpusDoc } from "./builders";

/** @ の行き先になる、ふつうのノート */
function simple(id: string, title: string, over: Parameters<typeof docOf>[2] = {}): CorpusDoc {
  return entry(id, docOf(title, [para(`p-${id}`, txt(`${title}の本文`))], { kind: "note", ...over }));
}

/** @ をたくさん持つノート */
function mentionsHub(): CorpusDoc {
  const cellMention = [
    txt("@ノートA", { textColor: "blue", tableRowIdentity: "row_cell_a" }),
    txt(" と "),
    { type: "link", href: "https://example.com/recipe", content: [txt("レシピ")] },
  ];
  const doc = docOf(
    "つながりの見本",
    [
      // ふつうのノートへの @（knowledgeLinks と noteLinks の両方にある）
      para("p-m-both", txt("参照: "), mention("ノートA")),
      // knowledgeLinks だけにある @
      para("p-m-klonly", txt("参照: "), mention("ノートB")),
      // 本文から @ の文字を消して、記録だけ残ったもの
      para("p-m-gone", txt("ノートCのことは文字では書いていない")),
      // ナレッジへのリンク
      para("p-m-wiki", mention("グルテン"), txt(" の話")),
      // 素材の @（接頭辞つき。citedAssetFileIds にもあるもの）
      para("p-m-pdf", mention("パンの本.pdf")),
      // 素材の @（knowledgeLinks だけ・citedAssetFileIds には無い）
      para("p-m-data", mention("焼成温度.csv")),
      // 素材の @（citedAssetFileIds だけ・knowledgeLinks には無い）
      para("p-m-cited", txt("画像を引用した")),
      // ゴミ箱のノート・索引に無いノートへの線
      para("p-m-trash", mention("捨てたメモ")),
      para("p-m-ghost", mention("消えたノート")),
      // アーカイブのノート・ゴミ箱とアーカイブのナレッジへの線
      para("p-m-arch", mention("しまったメモ")),
      para("p-m-claim-flagged", mention("捨てた知見"), txt(" と "), mention("しまった知見")),
      // 外部資料の接頭辞
      para("p-m-ext", txt("外の資料を引いた")),
      // 表のセルの中の @ とリンク・行に紐付けたノート
      tableBlock("tbl-mentions", [
        ["名前", "メモ"],
        [rowCell("サンプルA", "row_a"), cellMention],
        [rowCell("サンプルB", "row_b"), "なし"],
      ]),
    ],
    {
      kind: "note",
      noteLinks: [
        { targetNoteId: "note-a", sourceBlockId: "p-m-both", type: "derived_from" },
        { targetNoteId: "trashed-note", sourceBlockId: "p-m-trash", type: "derived_from" },
        { targetNoteId: "ghost-note", sourceBlockId: "p-m-ghost", type: "derived_from" },
        { targetNoteId: "archived-note", sourceBlockId: "p-m-arch", type: "derived_from" },
      ],
      citedAssetFileIds: ["file-pdf-1", "file-img-2", "url:https://example.com/article"],
    },
    {
      knowledgeLinks: [
        refLink("kl-a", "p-m-both", "note-a", { targetNoteTitle: "ノートA" }),
        refLink("kl-b", "p-m-klonly", "note-b", { targetNoteTitle: "ノートB" }),
        refLink("kl-c", "p-m-gone", "note-c", { targetNoteTitle: "ノートC" }),
        refLink("kl-wiki", "p-m-wiki", "claim-gluten", { targetNoteTitle: "グルテンが粘りを作る" }),
        refLink("kl-pdf", "p-m-pdf", "pdf:file-pdf-1", { targetNoteTitle: "パンの本.pdf" }),
        refLink("kl-data", "p-m-data", "data:file-csv-1", { targetNoteTitle: "焼成温度.csv" }),
        refLink("kl-trash", "p-m-trash", "trashed-note", { targetNoteTitle: "捨てたメモ" }),
        refLink("kl-ghost", "p-m-ghost", "ghost-note", { targetNoteTitle: "消えたノート" }),
        refLink("kl-arch", "p-m-arch", "archived-note", { targetNoteTitle: "しまったメモ" }),
        refLink("kl-claim-trashed", "p-m-claim-flagged", "claim-trashed", { targetNoteTitle: "捨てた知見" }),
        refLink("kl-claim-archived", "p-m-claim-flagged", "claim-archived", { targetNoteTitle: "しまった知見" }),
        // citedAssetFileIds の url: とは別の URL（同じ ID だと違いが見えなくなる）
        refLink("kl-url", "p-m-ext", "url:https://example.com/linked-only"),
        refLink("kl-chat", "p-m-ext", "chat:chat-1"),
        refLink("kl-memo", "p-m-ext", "memo:memo-1"),
        refLink("kl-doc", "p-m-ext", "document:file-doc-1"),
        refLink("kl-conv", "p-m-ext", "conversation:conv-claude-code-sess1"),
        refLink("kl-shared", "p-m-ext", "shared:shared-9"),
        refLink("kl-cell", "tbl-mentions", "note-a", { targetNoteTitle: "ノートA", sourceRowIdentity: "row_cell_a" }),
      ],
      tableMeta: {
        "tbl-mentions": {
          caption: "サンプル表",
          columns: { 名前: ["note-link"] } as never,
          noteLinks: { サンプルA: "note-a", "@サンプルB": "note-b" },
        },
      },
    },
  );
  return entry("mentions-hub", doc);
}

export function mentionDocs(): CorpusDoc[] {
  return [
    simple("note-a", "ノートA"),
    simple("note-b", "ノートB"),
    simple("note-c", "ノートC"),
    mentionsHub(),
  ];
}
