// 見本: 古い形の文書（version 1〜5）・知らない欄を持つ文書・2 ページ目以降に関係を持つ文書
//
// 古い形は保存された JSON のまま（読み込み時の移行 migrateToLatest をまだ通していない形）で置く。
// 読み手に届く前に移行を通るかどうかは経路で違うので、固定値のテストが両方を作る。

import { withFutureFields } from "../../lib/document-unknown-fields.test-helpers";
import type { GraphiumDocument } from "../../lib/document-types";
import {
  T_CREATED,
  T_MODIFIED,
  blockLink,
  docOf,
  entry,
  heading,
  mediaBlock,
  mention,
  pageOf,
  para,
  refLink,
  step,
  tableBlock,
  txt,
  material,
  tool,
  output,
  type CorpusDoc,
} from "./builders";

const raw = (version: number, page: Record<string, unknown>, over: Record<string, unknown> = {}): GraphiumDocument =>
  ({
    version,
    title: `古い形 v${version}`,
    pages: [{ id: "page-1", title: `古い形 v${version}`, ...page }],
    createdAt: T_CREATED,
    modifiedAt: T_MODIFIED,
    ...over,
  }) as unknown as GraphiumDocument;

/** version 1: links（provLinks / knowledgeLinks に分かれる前）・ブラケットの旧ラベル・旧サイドストア */
function legacyV1(): CorpusDoc {
  const doc = raw(
    1,
    {
      blocks: [
        heading("h-1", 2, "こねる"),
        para("p-1", txt("強力粉 300g")),
        para("p-2", txt("生地ができた")),
        tableBlock("t-idx", [["名前"], ["サンプルA"]]),
      ],
      labels: { "h-1": "[手順]", "p-1": "[材料]", "p-2": "[結果]" },
      links: [
        { id: "ol-1", sourceBlockId: "h-1", targetBlockId: "p-1", type: "used", createdBy: "human" },
        { id: "ol-2", sourceBlockId: "h-1", targetBlockId: "p-2", type: "generated", createdBy: "human" },
        { id: "ol-3", sourceBlockId: "h-1", targetBlockId: "", type: "informed_by", targetNoteId: "step-knead", createdBy: "human" },
        { id: "ol-4", sourceBlockId: "p-1", targetBlockId: "", type: "reference", targetNoteId: "note-a", createdBy: "human" },
        // 種類の無い古い線
        { id: "ol-5", sourceBlockId: "p-2", targetBlockId: "p-1", createdBy: "human" },
      ],
      indexTables: { "t-idx": { サンプルA: "note-a" } },
      logTables: { "t-idx": { name: "古い記録表" } },
      highlights: [{ id: "hl-1", blockId: "p-1", from: 0, to: 3, label: "material", entityId: "ent_old_flour", text: "強力粉" }],
    },
    { sourceUrl: "https://example.com/old-article" },
  );
  return entry("legacy-v1", doc);
}

/** version 2: 分かれた後・ブラケットの旧ラベルのまま */
function legacyV2(): CorpusDoc {
  const doc = raw(
    2,
    {
      blocks: [
        heading("h-1", 2, "発酵"),
        para("p-1", txt("生地")),
        para("p-2", txt("発酵器")),
        para("p-3", txt("発酵した生地")),
        tableBlock("t-idx", [["名前"], ["サンプルB"]]),
      ],
      labels: { "h-1": "[操作]", "p-1": "[使用したもの]", "p-2": "[ツール]", "p-3": "[産物]" },
      provLinks: [
        blockLink("ol-1", "used", "h-1", "p-1"),
        blockLink("ol-2", "informed_by", "h-1", "", { targetNoteId: "step-knead", targetEntityId: "ent_dough" }),
      ],
      knowledgeLinks: [refLink("ok-1", "p-1", "note-b")],
      indexTables: { "t-idx": { サンプルB: "note-b" } },
    },
    { noteLinks: [{ targetNoteId: "note-b", sourceBlockId: "p-1", type: "derived_from" }] },
  );
  return entry("legacy-v2", doc);
}

/** version 3: 内部キーだが "result"（出力の意味）が残っている */
function legacyV3(): CorpusDoc {
  const doc = raw(
    3,
    {
      blocks: [
        heading("h-1", 2, "焼く"),
        para("p-1", txt("丸めた生地")),
        para("p-2", txt("焼き上がり")),
      ],
      labels: { "h-1": "procedure", "p-1": "material", "p-2": "result" },
      provLinks: [blockLink("ol-1", "generated", "h-1", "p-2")],
      knowledgeLinks: [refLink("ok-1", "p-2", "claim-gluten", { targetNoteTitle: "グルテンが粘りを作る" })],
    },
    { derivedFromNoteId: "step-proof", sourcePdfFileId: "file-pdf-1" },
  );
  return entry("legacy-v3", doc);
}

/** version 4: ブロック単位の物の印（labels に material など）が残っている */
function legacyV4(): CorpusDoc {
  const doc = raw(
    4,
    {
      blocks: [
        heading("h-1", 2, "盛り付け"),
        para("p-1", txt("皿")),
        para("p-2", txt("パン")),
        para("p-3", txt("温かいうちに出す")),
      ],
      labels: { "h-1": "procedure", "p-1": "tool", "p-2": "output", "p-3": "attribute" },
      provLinks: [blockLink("ol-1", "used", "h-1", "p-1")],
      knowledgeLinks: [],
      mediaInlineLabels: {},
      highlights: [{ id: "hl-1", blockId: "p-2", from: 0, to: 2, label: "output", entityId: "ent_bread", text: "パン" }],
    },
    { templateFrom: { officialTemplateId: "experiment", title: "実験", usedAt: T_CREATED } },
  );
  return entry("legacy-v4", doc);
}

/** version 5: 物の印は文字の書式。手順は見出し＋ラベル（step に畳まれる前） */
function legacyV5(): CorpusDoc {
  const doc = raw(
    5,
    {
      blocks: [
        heading("h-1", 2, "こねる"),
        para("p-1", material("強力粉", "ent_flour"), txt(" を "), tool("ボウル", "ent_bowl"), txt(" で混ぜて "), output("生地", "ent_dough")),
        heading("h-2", 2, "寝かせる"),
        para("p-2", txt("30 分おく")),
        heading("h-3", 2, "考察"),
        para("p-3", txt("考察の本文")),
      ],
      labels: { "h-1": "procedure", "h-2": "procedure", "h-3": "free.discussion" },
      provLinks: [blockLink("ol-1", "informed_by", "h-2", "h-1")],
      knowledgeLinks: [],
    },
    { citedAssetFileIds: ["file-img-2"] },
  );
  return entry("legacy-v5", doc);
}

/** 知らない欄を持つ文書（同じ版・新しい版の 2 通り）。ナレッジとスキルも */
function futureDocs(): CorpusDoc[] {
  const base = docOf(
    "知らない欄のあるノート",
    [
      step("s-f1", "こねる", [para("p-f1", material("粉", "ent_f_flour"), txt(" と "), output("生地", "ent_f_dough"))]),
      para("p-f2", txt("参照: "), mention("ノートA")),
    ],
    { kind: "note", sourceUrl: "https://example.com/future" },
    {
      provLinks: [blockLink("fl-1", "informed_by", "s-f1", "", { targetNoteId: "step-knead", targetEntityId: "ent_dough" })],
      knowledgeLinks: [refLink("fk-1", "p-f2", "note-a", { targetNoteTitle: "ノートA" })],
    },
  );
  const wikiBase = docOf(
    "知らない欄のある知見",
    [para("p-fw", txt("知見の本文"))],
    {
      source: "ai",
      wikiMeta: {
        kind: "claim",
        derivedFromNotes: ["step-knead", "pdf:file-pdf-1"],
        derivedFromChats: [],
        generatedAt: T_CREATED,
        generatedBy: { model: "assistant-model", version: "1" },
        topicIds: ["topic-bread"],
      },
    },
    { knowledgeLinks: [refLink("fwk-1", "p-fw", "step-knead")] },
  );
  const skillBase = docOf("知らない欄のあるスキル", [para("p-fs", txt("手順"))], {
    source: "skill",
    skillMeta: { description: "説明", availableForIngest: true, createdAt: T_CREATED },
  });
  return [
    entry("future-same-version", withFutureFields(base, { newerVersion: false })),
    entry("future-newer-version", withFutureFields(base)),
    entry("future-wiki", withFutureFields(wikiBase, { newerVersion: false }), { dir: "wiki" }),
    entry("future-skill", withFutureFields(skillBase, { newerVersion: false }), { dir: "wiki" }),
  ];
}

/** 2 ページ目に関係（knowledgeLinks・provLinks・画像・リンク）を持つ文書 */
function multiPage(): CorpusDoc {
  const doc: GraphiumDocument = {
    version: 6,
    title: "2 ページあるノート",
    kind: "note",
    pages: [
      pageOf({
        id: "page-1",
        title: "1 ページ目",
        blocks: [para("p-mp1", txt("1 ページ目の本文"))],
      }),
      pageOf({
        id: "page-2",
        title: "2 ページ目",
        blocks: [
          step("s-mp2", "2 ページ目の手順", [para("p-mp2", material("粉", "ent_mp_flour"), txt(" を使う"), mention("ノートB"))]),
          mediaBlock("img-mp2", "image", { url: "media-server://file-img-7", name: "2ページ目の写真.png" }),
          para("p-mp3", { type: "link", href: "https://example.com/page2", content: [txt("2 ページ目のリンク")] }),
        ],
        provLinks: [blockLink("mpl-1", "informed_by", "s-mp2", "", { targetNoteId: "step-proof", targetEntityId: "ent_round" })],
        knowledgeLinks: [refLink("mpk-1", "p-mp2", "note-b", { targetNoteTitle: "ノートB" })],
        mediaInlineLabels: { "img-mp2": { label: "output", entityId: "ent_mp_photo" } },
      }),
    ],
    noteLinks: [{ targetNoteId: "note-b", sourceBlockId: "p-mp2", type: "derived_from" }],
    createdAt: T_CREATED,
    modifiedAt: T_MODIFIED,
  } as GraphiumDocument;
  return entry("multi-page", doc);
}

export function legacyDocs(): CorpusDoc[] {
  return [legacyV1(), legacyV2(), legacyV3(), legacyV4(), legacyV5(), ...futureDocs(), multiPage()];
}
