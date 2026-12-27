// 関所が見る欄と、ノートがほかを指す場所の一覧（RELATION_SITE_VALUES）の突き合わせ。
// 一覧に場所が増えたら 1 つ目の試験が落ちる。そのときは、下の文書にその場所を足すか、対象外に理由を書く
import { describe, expect, it } from "vitest";
import { extractNoteRelations } from "../features/relations/extract-note-relations";
import type { GraphiumDocument } from "../lib/document-types";
import { RELATION_SITE_VALUES, type RelationSite } from "../lib/prov-types";
import { dropLocalRefsFromDocument } from "./foreign-refs";

const HERE = "11111111-1111-4111-8111-111111111111";
const FAR = "foreign-";

/** この端末のノート・素材を id で指さない場所 */
const OUT_OF_SCOPE: Partial<Record<RelationSite, string>> = {
  "doc.templateFrom": "テンプレートの id",
  "doc.forkedFrom": "共有エントリの id",
  "doc.sharedRef": "共有エントリの id",
  "block.sharedCitation": "共有エントリの id",
  "doc.importSource": "取り込んだファイルのハッシュ",
  "doc.sourceUrl": "Web ページの URL",
  "block.inlineLink": "押すまで開かない URL",
  "doc.noteContexts": "フォルダの名前",
  "wikiMeta.derivedFromChats": "アプリの中の会話の id",
  "documentProvenance.activities.used": "編集の履歴（複製では引き継がない）",
  "documentProvenance.revisions.paperInputs": "編集の履歴（複製では引き継がない）",
  "documentProvenance.revisions.voiceInputs": "編集の履歴（複製では引き継がない）",
};
const inScope = RELATION_SITE_VALUES.filter((site) => !(site in OUT_OF_SCOPE));

const options = { headerRow: 1, endRow: 5, delimiter: "comma", collapseConsecutive: false };
const source = { kind: "delimited-file", fileName: "a.csv", fileId: HERE, importedAt: "t", options, derivation: { fromFileId: HERE } };
const link = { id: "l", sourceBlockId: "b", targetNoteId: HERE, type: "references" };
const block = (type: string, props: Record<string, unknown>, content?: unknown) => ({ id: type, type, props, content, children: [] });

/** すべての場所に、この端末の id を入れた文書 */
const doc = {
  version: 5,
  title: "T",
  derivedFromNoteId: HERE,
  sourcePdfFileId: HERE,
  sourceDocumentFileId: HERE,
  sourceTextFileId: HERE,
  citedAssetFileIds: [HERE],
  partOfPlanNoteId: HERE,
  noteLinks: [link],
  wikiMeta: Object.fromEntries(
    ["derivedFromNotes", "derivedFromClaims", "citedKnowledgeIds", "topicIds", "conflictsWith", "relatedAtoms", "reconciledWith"].map(
      (key) => [key, [HERE]],
    ),
  ),
  pages: [
    {
      id: "p",
      title: "T",
      labels: {},
      provLinks: [link],
      knowledgeLinks: [link],
      links: [link],
      tableMeta: { t: { columns: {}, noteLinks: { a: HERE }, source } },
      indexTables: { t: { a: HERE } },
      memoQuotes: { b: { captureId: HERE, quotedAt: "t" } },
      blocks: [
        block("paragraph", {}, [{ type: "inlineImage", props: { fileId: HERE } }]),
        block("image", { url: `file-media://${HERE}` }),
        block("dataTable", { source: JSON.stringify(source) }),
        block("meetingTranscript", { fileId: HERE, minutesNoteId: HERE, memoNoteIds: JSON.stringify([HERE]) }),
        block("chart", {
          config: JSON.stringify({ series: [{ sourceBlockId: `asset:${HERE}`, yColumn: "v" }], assetSources: [{ fileId: HERE, options }] }),
        }),
        block("mcpApp", { source: "html", htmlFileId: HERE, snapshotFileId: HERE }),
        block("python", {
          output: JSON.stringify({
            v: 1,
            ranAt: "2026-12-24T00:00:00.000Z",
            codeSha256: "a".repeat(64),
            runtime: "pyodide 314.0.8",
            packages: [],
            stdout: "",
            stderr: "",
            repr: "",
            error: "",
            images: [{ fileId: HERE, width: 1, height: 1 }],
          }),
        }),
      ],
    },
  ],
} as unknown as GraphiumDocument;

/** この端末の id を、そのままの形で指している場所 */
const sitesPointingHere = (d: GraphiumDocument) =>
  new Set(
    extractNoteRelations("self", d)
      .filter(({ to }) => JSON.stringify(to).split(`${FAR}${HERE}`).join("").includes(HERE))
      .map(({ site }) => site),
  );

describe("関所が見る欄は、ノートがほかを指す場所の一覧を覆う", () => {
  it("上の文書は、対象のすべての場所に id が入っている（一覧に増えた場所を見落とさない）", () => {
    expect([...sitesPointingHere(doc)].sort()).toEqual([...inScope].sort());
  });

  it("関所を通すと、この端末の id を指す場所は残らない", () => {
    expect([...sitesPointingHere(dropLocalRefsFromDocument(doc, { isLocalId: (id) => id === HERE }))]).toEqual([]);
  });

  it("この端末に無い id なら、1 か所も変わらない", () => {
    // 抽出テキストとメモは、この端末にあるかを確かめられないので、自分のノートに無ければ外れる
    const unindexed = new Set<RelationSite>(["doc.sourceTextFileId", "page.memoQuotes"]);
    const kept = sitesPointingHere(dropLocalRefsFromDocument(doc, { isLocalId: () => false }));
    expect([...kept].sort()).toEqual(inScope.filter((site) => !unindexed.has(site)).sort());
  });
});
