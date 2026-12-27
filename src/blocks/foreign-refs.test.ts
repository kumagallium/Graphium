// 他人が中身を決めた文書の、素材・ノートを id で指す欄の関所:
// この端末に無い id は触らないこと。この端末の id は、利用者自身のノートに同じ種類で同じ id があるときだけ
// 残ること。残す表の読む範囲・録音を伏せる印は、利用者のノートに合うこと
import { describe, expect, it } from "vitest";
import type { GraphiumDocument } from "../lib/document-types";
import { parsePythonOutput } from "../features/python-block/python";
import { parseDataTableSource } from "./data-table/source";
import {
  collectLocalRefs,
  dropLocalRefs,
  dropLocalRefsFromDocument,
  localRefJudgeOf,
  type LocalRefPolicy,
} from "./foreign-refs";

const HERE = "11111111-1111-4111-8111-111111111111";
const HERE_2 = "22222222-2222-4222-8222-222222222222";
const THERE = "99999999-9999-4999-8999-999999999999";
const BLOB = `shared-blob:sha256:${"a".repeat(64)}`;
/** この端末にあるのは HERE と HERE_2 だけ */
const isLocalId = (id: string) => id === HERE || id === HERE_2;

const block = (type: string, props: Record<string, unknown>, children: unknown[] = []) => ({
  id: `b-${type}`,
  type,
  props,
  children,
});
const inlineImage = (fileId: string) => ({ type: "inlineImage", props: { fileId, name: "n", width: 20 } });
const chart = (config: Record<string, unknown>, sourceBlockId = "") => block("chart", { config: JSON.stringify(config), sourceBlockId });
const options = { headerRow: 1, endRow: 50, delimiter: "comma", collapseConsecutive: false };
const table = (over: Record<string, unknown> = {}) =>
  block("dataTable", {
    caption: "測定",
    source: JSON.stringify({ kind: "delimited-file", fileName: "a.csv", importedAt: "t", options, ...over }),
  });
const meeting = (over: Record<string, unknown>) =>
  block("meetingTranscript", { recordingId: "r1", fileId: "", maskSensitive: false, expanded: false, ...over });
const pythonOutput = (...ids: string[]) =>
  JSON.stringify({
    v: 1,
    ranAt: "2026-12-24T00:00:00.000Z",
    codeSha256: "a".repeat(64),
    runtime: "pyodide 314.0.8",
    packages: [],
    stdout: "",
    stderr: "",
    repr: "",
    error: "",
    images: ids.map((fileId) => ({ fileId, width: 10, height: 10 })),
  });
const docOf = (blocks: unknown[], over: Record<string, unknown> = {}, page: Record<string, unknown> = {}) =>
  ({
    version: 5,
    title: "T",
    pages: [{ id: "p", title: "T", blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    createdAt: "t",
    modifiedAt: "t",
    ...over,
  }) as unknown as GraphiumDocument;

/** 1 つのブロックを関所に通した形 */
const gatedBlock = (b: unknown, policy: LocalRefPolicy = { isLocalId }) => dropLocalRefs([b], localRefJudgeOf(policy))[0];
/** 1 つのブロックを関所に通した欄 */
const gated = (b: { type: string; props: Record<string, unknown> }, policy?: LocalRefPolicy) =>
  (gatedBlock(b, policy) as typeof b).props;
const sourceOf = (props: Record<string, unknown>) => parseDataTableSource(props.source)!;

type Kind<T> = { name: string; make: (id: string) => T; gone: (id: string) => T };

/** 種類ごとに、id を 1 つ入れたブロックと、関所を通したあとの形 */
const KINDS: Kind<unknown>[] = [
  ...["image", "video", "audio", "file", "pdf"].map((type) => ({
    name: `${type} の url`,
    make: (id: string) => block(type, { url: `file-media://${id}`, name: "n" }),
    gone: () => block(type, { url: "", name: "n" }),
  })),
  {
    name: "自作の画面の HTML",
    make: (id) => block("mcpApp", { source: "html", htmlFileId: id, snapshotFileId: "" }),
    gone: (id) => block("mcpApp", { source: "html", htmlFileId: `foreign-${id}`, snapshotFileId: "" }),
  },
  {
    name: "画面の静止画",
    make: (id) => block("mcpApp", { source: "", htmlFileId: "", snapshotFileId: id }),
    gone: () => block("mcpApp", { source: "", htmlFileId: "", snapshotFileId: "" }),
  },
  {
    name: "Python の図",
    make: (id) => block("python", { code: "", output: pythonOutput(id) }),
    gone: (id) => block("python", { code: "", output: pythonOutput(`foreign-${id}`) }),
  },
  { name: "データ表の元ファイル", make: (id) => table({ fileId: id }), gone: () => table() },
  {
    name: "データ表の絞り込みの元",
    make: (id) => table({ derivation: { fromFileId: id, fromFileName: "b.csv" } }),
    gone: () => table({ derivation: { fromFileName: "b.csv" } }),
  },
  { name: "録音", make: (id) => meeting({ fileId: id }), gone: () => meeting({}) },
  { name: "議事録のノート", make: (id) => meeting({ minutesNoteId: id }), gone: () => meeting({ minutesNoteId: "" }) },
  {
    name: "メモのノート",
    make: (id) => meeting({ memoNoteIds: JSON.stringify([id]) }),
    gone: () => meeting({ memoNoteIds: "" }),
  },
  ...[
    {
      name: "チャートの系列",
      shape: (id: string) =>
        chart({ series: [`asset:${id}`, "b1"].map((sourceBlockId) => ({ sourceBlockId, xColumn: "t", yColumn: "v" })) }),
    },
    { name: "チャートの読み方の控え", shape: (id: string) => chart({ series: [], assetSources: [{ fileId: id, fileName: "a.csv", options }] }) },
    { name: "旧形式のチャートの元", shape: (id: string) => chart({ xColumn: "t", yColumns: ["v"] }, `asset:${id}`) },
    { name: "段落の中の画像", shape: (id: string) => ({ ...block("paragraph", {}), content: ["文", inlineImage(id)] }) },
    {
      name: "リンクの中の画像",
      shape: (id: string) => ({ ...block("paragraph", {}), content: [{ type: "link", href: "https://example.com", content: [inlineImage(id)] }] }),
    },
    ...[
      { name: "表のセルの中の画像", cell: (id: string) => ({ type: "tableCell", props: {}, content: [inlineImage(id)] }) },
      { name: "旧形式の表のセルの中の画像", cell: (id: string) => [inlineImage(id)] },
    ].map(({ name, cell }) => ({
      name,
      shape: (id: string) => ({ ...block("table", {}), content: { type: "tableContent", rows: [{ cells: [cell(id)] }] } }),
    })),
  ].map(({ name, shape }) => ({ name, make: shape, gone: (id: string) => shape(`foreign-${id}`) })),
];

describe("dropLocalRefs（ブロック）", () => {
  it.each(KINDS)("$name: この端末に無い id は触らない（同じ配列を返す）", ({ make }) => {
    const blocks = [make(THERE)];
    expect(dropLocalRefs(blocks, localRefJudgeOf({ isLocalId }))).toBe(blocks);
  });

  it.each(KINDS)("$name: この端末の id は外す。元の木は変えない", ({ make, gone }) => {
    const b = make(HERE);
    const before = structuredClone(b);
    expect(gatedBlock(b)).toEqual(gone(HERE));
    expect(b).toEqual(before);
  });

  it.each(KINDS)("$name: 自分のノートに同じ id があれば残す", ({ make }) => {
    const blocks = [make(HERE)];
    const judge = localRefJudgeOf({ isLocalId, own: [docOf([make(HERE)])] });
    expect(dropLocalRefs(blocks, judge)).toBe(blocks);
  });

  it.each(KINDS)("$name: 材料を渡さなければ、どの id も外す", ({ make, gone }) => {
    expect(gatedBlock(make(THERE), {})).toEqual(gone(THERE));
  });

  it("自分のノートと比べるのは、同じ種類どうしだけ", () => {
    // 自分のノートでは録音として使っている id を、表・素材として指す
    const own = [docOf([meeting({ fileId: HERE })])];
    expect(sourceOf(gated(table({ fileId: HERE }), { isLocalId, own })).fileId).toBeUndefined();
    expect(gated(block("audio", { url: `file-media://${HERE}` }), { isLocalId, own }).url).toBe("");
    // 自分のノートでは絞り込みの元として持っているだけの id を、表の元ファイルとして指す
    const derived = [docOf([table({ fileId: HERE_2, derivation: { fromFileId: HERE } })])];
    expect(sourceOf(gated(table({ fileId: HERE }), { isLocalId, own: derived })).fileId).toBeUndefined();
  });

  it("入れ子のブロックも見る。変わらない兄弟は同じ参照のまま", () => {
    const keep = block("image", { url: "https://example.com/a.png" });
    const inner = block("image", { url: `local-media://${HERE}` });
    const parent = block("paragraph", {}, [keep, inner]);
    const [out, tail] = dropLocalRefs([parent, keep], localRefJudgeOf({ isLocalId })) as any[];
    expect(out.children[0]).toBe(keep);
    expect(out.children[1].props.url).toBe("");
    expect(tail).toBe(keep);
  });

  it("共有の置き場に写した素材の参照は、材料が無くても残す", () => {
    const blocks = [
      block("image", { url: BLOB }),
      block("mcpApp", { source: "html", htmlFileId: BLOB, snapshotFileId: BLOB }),
      block("python", { code: "", output: pythonOutput(BLOB) }),
    ];
    expect(dropLocalRefs(blocks, localRefJudgeOf())).toBe(blocks);
  });

  it("素材の url は、保存先が手元の素材として読む形をすべて見る", () => {
    for (const url of [
      `file-media://${HERE}`,
      `local-media://${HERE}`,
      `media-server://${HERE}`,
      `media://${HERE}`,
      `FILE-MEDIA://${HERE}`,
      ` file-media://${HERE}`,
      `https://lh3.googleusercontent.com/d/${HERE}`,
      `https://lh3.googleusercontent.com/d/${HERE}=s0`,
    ]) {
      expect(gated(block("image", { url })).url, url).toBe("");
    }
    for (const url of [
      "https://example.com/a.png",
      `https://example.com/?u=file-media://${HERE}`,
      `https://lh3.googleusercontent.com/d/${THERE}=s0`,
      "data:image/png;base64,AAAA",
      "",
    ]) {
      expect(gated(block("image", { url })).url, url).toBe(url);
    }
  });

  it("索引に載らない置き場を指す url は、自分のノートにあるものだけ残す", () => {
    const b = block("image", { url: `media-text:${THERE}` });
    expect(gated(b).url).toBe("");
    expect(gated(b, { isLocalId, own: [docOf([b])] }).url).toBe(b.props.url);
  });

  it("文字列でない id・読めない値でも落ちない", () => {
    expect(sourceOf(gated(table({ fileId: [HERE] }))).fileId).toBeUndefined();
    expect(sourceOf(gated(table({ fileId: 1, derivation: { fromFileId: [HERE] } }))).derivation).toEqual({});
    const odd = [
      block("image", { url: 1 as unknown as string }),
      block("dataTable", { source: "{" }),
      block("python", { output: "{}" }),
      meeting({ fileId: 3, memoNoteIds: "x" }),
      null,
      { type: 1, props: null, children: "x" },
    ];
    expect(dropLocalRefs(odd, localRefJudgeOf())).toBe(odd);
  });

  it("画面の HTML の参照は、空ではなく引けない id にする（二重には付けない）", () => {
    const once = gated(block("mcpApp", { source: "html", htmlFileId: HERE }), {});
    expect(once.htmlFileId).toBe(`foreign-${HERE}`);
    expect(gated(block("mcpApp", once), {}).htmlFileId).toBe(`foreign-${HERE}`);
    // 図の id は 200 字まで。長い id でも、読める形のまま残る
    const long = gated(block("python", { code: "", output: pythonOutput("a".repeat(200)) }), {});
    expect(parsePythonOutput(long.output)?.images[0].fileId).toHaveLength(200);
  });

  it("ノートの中の表を読むチャート・設定の読めないチャートは触らない", () => {
    const blocks = [
      chart({ series: [{ sourceBlockId: HERE, yColumn: "v" }, null], assetSources: "x" }, HERE),
      block("chart", { config: "{", sourceBlockId: "" }),
      block("chart", {}),
    ];
    expect(dropLocalRefs(blocks, localRefJudgeOf())).toBe(blocks);
  });

  it("メモのノートは、当たったものだけを外す", () => {
    const props = gated(meeting({ memoNoteIds: JSON.stringify([THERE, HERE]) }));
    expect(props.memoNoteIds).toBe(JSON.stringify([THERE]));
  });
});

describe("残す表・録音は、自分のノートの見せ方に合わせる", () => {
  const wide = { ...options, endRow: 9999 };

  it("表の読む範囲が自分のノートと違えば、自分のノートの範囲に戻す", () => {
    const own = [docOf([table({ fileId: HERE })])];
    expect(sourceOf(gated(table({ fileId: HERE, options: wide }), { isLocalId, own })).options).toEqual(options);
    // 自分のノートで 2 通りに読んでいれば、どちらもそのまま
    const both = [docOf([table({ fileId: HERE }), table({ fileId: HERE, options: wide })])];
    expect(sourceOf(gated(table({ fileId: HERE, options: wide }), { isLocalId, own: both })).options).toEqual(wide);
  });

  it("省ける欄の有無だけの違いは、同じ範囲とみなす", () => {
    const b = table({ fileId: HERE, options: { ...options, customDelimiter: "" } });
    const blocks = [b];
    const own = [docOf([table({ fileId: HERE })])];
    expect(dropLocalRefs(blocks, localRefJudgeOf({ isLocalId, own }))).toBe(blocks);
  });

  it("伏せてある録音・展開済みの録音は、その印のまま", () => {
    const own = [docOf([meeting({ fileId: HERE, maskSensitive: true }), meeting({ fileId: HERE_2, expanded: true })])];
    expect(gated(meeting({ fileId: HERE }), { isLocalId, own })).toMatchObject({ fileId: HERE, maskSensitive: true, expanded: false });
    expect(gated(meeting({ fileId: HERE_2 }), { isLocalId, own })).toMatchObject({ fileId: HERE_2, maskSensitive: false, expanded: true });
  });

  it("相手が伏せた録音は、伏せたまま（自分のノートで伏せていなくても戻さない）", () => {
    const blocks = [meeting({ fileId: HERE, maskSensitive: true })];
    const own = [docOf([meeting({ fileId: HERE })])];
    expect(dropLocalRefs(blocks, localRefJudgeOf({ isLocalId, own }))).toBe(blocks);
  });

  it("この端末に無い表・録音の見せ方は触らない", () => {
    const blocks = [table({ fileId: THERE, options: wide }), meeting({ fileId: THERE })];
    const own = [docOf([table({ fileId: HERE }), meeting({ fileId: HERE, maskSensitive: true })])];
    expect(dropLocalRefs(blocks, localRefJudgeOf({ isLocalId, own }))).toBe(blocks);
  });
});

/** 当たらない相手。外す欄の中で、そのまま残ること */
const OTHER = "https-other";
const link = (id: string) => ({ id: `l-${id}`, sourceBlockId: "b1", targetNoteId: id, type: "references" });
/** 表 t1 の注釈 */
const tableMeta = (over: Record<string, unknown>) => ({ tableMeta: { t1: { columns: {}, ...over } } });
const imported = (over: Record<string, unknown>) => tableMeta({ source: { kind: "xlsx", fileName: "a.xlsx", importedAt: "t", options, ...over } });

/** ページと文書の欄。id を 1 つ入れた文書と、関所を通したあとの文書 */
const FIELDS: Kind<GraphiumDocument>[] = [
  ...["provLinks", "knowledgeLinks", "links"].map((key) => ({
    name: `ページのつながり（${key}）`,
    make: (id: string) => docOf([], {}, { [key]: [link(id), link(`url:${OTHER}`)] }),
    gone: () => docOf([], {}, { [key]: [link(`url:${OTHER}`)] }),
  })),
  ...["pdf", "document", "data", "image", "conversation"].map((prefix) => ({
    name: `素材へのつながり（${prefix}:）`,
    make: (id: string) => docOf([], {}, { knowledgeLinks: [link(`${prefix}:${id}`)] }),
    gone: () => docOf([]),
  })),
  {
    name: "文書のつながり",
    make: (id) => docOf([], { noteLinks: [link(id), link(`url:${OTHER}`)] }),
    gone: () => docOf([], { noteLinks: [link(`url:${OTHER}`)] }),
  },
  {
    name: "派生元のノート",
    make: (id) => docOf([], { derivedFromNoteId: id, derivedFromBlockId: "b1" }),
    gone: () => docOf([]),
  },
  { name: "計画のノート", make: (id) => docOf([], { partOfPlanNoteId: id }), gone: () => docOf([]) },
  { name: "表の行につないだノート", make: (id) => docOf([], {}, tableMeta({ noteLinks: { a: id } })), gone: () => docOf([], {}, tableMeta({})) },
  { name: "旧形式の行につないだノート", make: (id) => docOf([], {}, { indexTables: { t1: { a: id } } }), gone: () => docOf([], {}, { indexTables: {} }) },
  { name: "ふつうの表の取り込み元", make: (id) => docOf([], {}, imported({ fileId: id })), gone: () => docOf([], {}, imported({})) },
  {
    name: "ふつうの表の絞り込みの元",
    make: (id) => docOf([], {}, imported({ derivation: { fromFileId: id, fromFileName: "b" } })),
    gone: () => docOf([], {}, imported({ derivation: { fromFileName: "b" } })),
  },
  ...["derivedFromNotes", "derivedFromClaims", "citedKnowledgeIds", "topicIds", "conflictsWith", "relatedAtoms", "reconciledWith"].map((key) => ({
    name: `ナレッジの欄（${key}）`,
    make: (id: string) => docOf([], { wikiMeta: { [key]: [id, { atomId: id }, `pdf:${id}`, `url:${OTHER}`] } }),
    gone: () => docOf([], { wikiMeta: { [key]: [`url:${OTHER}`] } }),
  })),
];

describe("dropLocalRefsFromDocument（ページと文書の欄）", () => {
  it.each(FIELDS)("$name: この端末に無い id は触らない", ({ make }) => {
    expect(dropLocalRefsFromDocument(make(THERE), { isLocalId })).toEqual(make(THERE));
  });

  it.each(FIELDS)("$name: この端末の id は外す。元の文書は変えない", ({ make, gone }) => {
    const doc = make(HERE);
    expect(dropLocalRefsFromDocument(doc, { isLocalId })).toEqual(gone(HERE));
    expect(doc).toEqual(make(HERE));
  });

  it.each(FIELDS)("$name: 自分のノートに同じ id があれば残す", ({ make }) => {
    expect(dropLocalRefsFromDocument(make(HERE), { isLocalId, own: [make(HERE)] })).toEqual(make(HERE));
  });

  it.each(FIELDS)("$name: 材料を渡さなければ、どの id も外す", ({ make, gone }) => {
    expect(dropLocalRefsFromDocument(make(THERE), {})).toEqual(gone(THERE));
  });

  it("同じ表の中では、当たった行のつながりだけを外す", () => {
    const doc = docOf([], {}, tableMeta({ noteLinks: { a: HERE, b: THERE } }));
    expect(dropLocalRefsFromDocument(doc, { isLocalId })).toEqual(docOf([], {}, tableMeta({ noteLinks: { b: THERE } })));
  });

  it("行のつながりと、ノートどうしのつながりは、別の種類として比べる", () => {
    // 自分のノートで文中のリンクとして使っているだけの相手は、行のつながりとしては残さない
    const own = [docOf([], {}, { knowledgeLinks: [link(HERE)] })];
    const doc = docOf([], {}, tableMeta({ noteLinks: { a: HERE } }));
    expect(dropLocalRefsFromDocument(doc, { isLocalId, own })).toEqual(docOf([], {}, tableMeta({})));
  });

  it("メモは、自分のノートにあるものだけ残す（この端末にあるかを確かめられない置き場のため）", () => {
    const quotes = { memoQuotes: { b1: { captureId: THERE, quotedAt: "t" } } };
    const doc = docOf([], {}, { ...quotes, knowledgeLinks: [link(`memo:${THERE}`)] });
    expect(dropLocalRefsFromDocument(doc, { isLocalId })).toEqual(docOf([], {}, { memoQuotes: {} }));
    expect(dropLocalRefsFromDocument(doc, { isLocalId, own: [doc] })).toEqual(doc);
  });
});

describe("dropLocalRefsFromDocument（会話・文書の欄）", () => {
  const chat = (message: Record<string, unknown>) => ({ chats: [{ id: "c", messages: [{ role: "user", content: "文", ...message }] }] });
  const messageOf = (doc: GraphiumDocument) => doc.chats![0].messages[0];

  it("会話の添付は、この端末のものだけ引けない id にする", () => {
    const attachments = [
      { id: HERE, title: "a" },
      { id: THERE, title: "b" },
    ];
    const doc = docOf([], chat({ attachments }));
    expect(messageOf(dropLocalRefsFromDocument(doc, { isLocalId })).attachments!.map((a) => a.id)).toEqual([`foreign-${HERE}`, THERE]);
    expect(messageOf(dropLocalRefsFromDocument(doc, { isLocalId, own: [doc] })).attachments).toEqual(attachments);
    expect(messageOf(doc).attachments).toEqual(attachments);
  });

  it("会話の画像は、自分のノートにあるものだけ残す（この端末にあるかを確かめられない置き場のため）", () => {
    const ref = "media-text:chatimg_0123456789abcdef";
    const doc = docOf([], chat({ images: [{ ref, mimeType: "image/png" }] }));
    expect(messageOf(dropLocalRefsFromDocument(doc, { isLocalId })).images![0].ref).toBe(`foreign-${ref}`);
    expect(messageOf(dropLocalRefsFromDocument(doc, { isLocalId, own: [doc] })).images![0].ref).toBe(ref);
  });

  it("会話の修正案の相手は、いつも引けない id にする（変更の中身は残す）", () => {
    const changes = [{ id: "x", op: "replace", blockId: "b", before: "前", after: "後" }];
    const doc = docOf([], chat({ editProposals: [{ id: "e", target: { kind: "note", id: THERE, title: "N" }, changes }] }));
    const out = messageOf(dropLocalRefsFromDocument(doc, { isLocalId, own: [doc] })).editProposals!;
    expect(out).toEqual([{ id: "e", target: { kind: "note", id: `foreign-${THERE}`, title: "N" }, changes }]);
  });

  it("文書の欄の素材の参照も同じ。Web ページの参照は残す", () => {
    const doc = docOf([], {
      citedAssetFileIds: [HERE, THERE, "url:https://example.com/a"],
      sourcePdfFileId: HERE,
      sourceDocumentFileId: THERE,
    });
    const out = dropLocalRefsFromDocument(doc, { isLocalId });
    expect(out.citedAssetFileIds).toEqual([THERE, "url:https://example.com/a"]);
    expect("sourcePdfFileId" in out).toBe(false);
    expect(out.sourceDocumentFileId).toBe(THERE);
    expect(dropLocalRefsFromDocument(doc, { isLocalId, own: [doc] })).toEqual(doc);
  });

  it("全ページを見る。変わらないページは同じ参照のまま", () => {
    const doc = docOf([block("image", { url: `file-media://${THERE}` })]);
    doc.pages.push({ ...doc.pages[0], id: "p2", blocks: [block("image", { url: `file-media://${HERE}` })] as any });
    const out = dropLocalRefsFromDocument(doc, { isLocalId });
    expect(out.pages[0]).toBe(doc.pages[0]);
    expect((out.pages[1].blocks[0] as any).props.url).toBe("");
  });

  it("形の崩れた文書でも落ちない", () => {
    const odd = { pages: [null, { blocks: "x" }], chats: [null, { messages: "x" }, { messages: [null] }] } as unknown as GraphiumDocument;
    expect(dropLocalRefsFromDocument(odd, { isLocalId })).toEqual(odd);
    const cited = docOf([], { citedAssetFileIds: [1, null, THERE] });
    expect(dropLocalRefsFromDocument(cited, { isLocalId }).citedAssetFileIds).toEqual([THERE]);
    const fields = docOf(
      [{ type: "paragraph", content: [null, 1, { type: "inlineImage" }, { type: "inlineImage", props: { fileId: 1 } }] }, { type: "table", content: { rows: "x" } }],
      { noteLinks: "x", wikiMeta: { topicIds: "x", relatedAtoms: [null, 1, {}] }, derivedFromNoteId: 1 },
      { provLinks: [null, {}], links: "x", tableMeta: { a: null, b: { noteLinks: "x", source: 1 } }, indexTables: { a: "x" }, memoQuotes: { a: null } },
    );
    expect(dropLocalRefsFromDocument(fields, { isLocalId })).toEqual(fields);
  });
});

describe("collectLocalRefs", () => {
  it("種類ごとの参照を並べる。共有の置き場の参照は入れない", () => {
    const doc = docOf([block("image", { url: `file-media://${HERE}` }), block("image", { url: BLOB }), table({ fileId: THERE })], {
      sourcePdfFileId: HERE_2,
    });
    expect(collectLocalRefs(doc)).toEqual([
      { kind: "media", id: HERE },
      { kind: "table", id: THERE },
      { kind: "cited", id: HERE_2 },
    ]);
  });
});
