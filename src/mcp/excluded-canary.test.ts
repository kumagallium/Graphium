// ゴミ箱と「参照しない」の相手が、どの道具の答えにも出ないことの回帰テスト。
//
// 外した相手（ノート・ページ・素材・メモ）の題・手順名・本文・ファイル名・URL には「CANARY」、
// ID には「zzhid」を入れる。生きているノートとページから、相手を指す欄をひと通り作り、サーバーに
// 登録されている道具を列挙して、読む道具を全部呼ぶ。答えにどちらの目印も出なければよい。
// 知らない道具が増えたら失敗する（新しい道具を足したら、呼ぶか、書き込みとして除くかをここで決める）。

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { createFileActivityLog } from "./activity";
import { createGraphiumMcpServer } from "./create-server";
import { registerAllTools } from "./register-all";
import { buildMinimalPdf } from "./test-support";

const NOW = "2026-12-01T00:00:00.000Z";
const HIDDEN = /canary|zzhid/i;
/** 生きているノートに書く語。検索の道具が何かを返すようにする */
const COMMON = "ゼニゴケ";

/** 呼ばない道具（ノート・素材・ページ・印を作る・変える・送るもの） */
const WRITE_TOOLS = [
  "mark_asterism_sent",
  "create_note",
  "save_answer",
  "revise_topic",
  "merge_topics",
  "archive_page",
  "restore_page",
  "undo_operation",
  "set_source_date",
  "submit_claims",
  "submit_rewrite",
  "submit_insights",
  "submit_insight_review",
  "submit_procedure",
  "submit_topic_page",
  "add_material",
  "offer_material",
  "propose_note_revision",
  "chart_offer_submit",
];

/** 呼ぶ道具（課題を配る道具は台帳に控えるだけで、中身を返すので呼ぶ） */
const READ_TOOLS = [
  "search_notes",
  "list_topics",
  "list_folders",
  "get_topic",
  "get_note",
  "get_note_steps",
  "find_notes_using",
  "list_entities",
  "trace_lineage",
  "export_asterism_knowledge",
  "export_prov",
  "export_asterism_claims",
  "get_source_text",
  "search_media",
  "check_knowledge",
  "list_source_check",
  "list_todos",
  "list_operations",
  "start_claim_task",
  "find_claims_for_task",
  "start_insight_task",
  "start_procedure_task",
  "start_topic_task",
  "submit_topic_routes",
  "get_topic_write_task",
  "list_media",
  "get_media_file",
  "show_note",
  "note_preview",
  "show_steps",
  "show_lineage",
  "show_knowledge_graph",
  "graph_payload",
  "graph_activity",
  "propose_chart",
  "chart_preview",
];

// ── 外す相手 ──
const HIDDEN_NOTES = ["zzhid-trash", "zzhid-excl", "zzhid-infolder", "zzhid-unlisted"];
const HIDDEN_PAGES = ["zzhid-topic-excl", "zzhid-topic-trash", "zzhid-claim-excl", "zzhid-claim-trash"];
const URL_EXCLUDED = "https://canary-excluded.example/canary-path";
const URL_TRASHED = "https://canary-trashed.example/canary-path";
const HIDDEN_SOURCES = [
  "pdf:zzhid-pdf",
  "document:zzhid-doc",
  `url:${URL_EXCLUDED}`,
  `url:${URL_TRASHED}`,
  "image:zzhid-img",
  "data:zzhid-csv",
  "data:zzhid-csv-trash",
  "conversation:zzhid-conv",
  "memo:zzhid-memo-excl",
  "memo:zzhid-memo-trash",
];
const HIDDEN_MEDIA = [
  "zzhid-pdf",
  "zzhid-doc",
  "zzhid-url",
  "zzhid-url-trash",
  "zzhid-img",
  "zzhid-csv",
  "zzhid-csv-trash",
  "zzhid-conv",
  "zzhid-audio",
];

const LIVE_NOTES = ["live-1", "live-2", "live-3", "live-4", "live-plan"];
const LIVE_PAGES = ["live-topic", "live-claim", "live-claim-2"];

function para(id: string, text: string) {
  return { id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] };
}

function step(id: string, title: string, children: unknown[] = []) {
  return { id, type: "step", props: {}, content: [{ type: "text", text: title, styles: {} }], children };
}

function tableBlock(id: string, header: string, rows: string[]) {
  const cell = (text: string) => [{ type: "text", text, styles: {} }];
  return {
    id,
    type: "table",
    props: {},
    content: { type: "tableContent", rows: [header, ...rows].map((r) => ({ cells: [cell(r), cell("1")] })) },
    children: [],
  };
}

function block(id: string, type: string, props: Record<string, unknown>) {
  return { id, type, props, children: [] };
}

function makeDoc(title: string, blocks: unknown[], over: Record<string, unknown> = {}, page: Record<string, unknown> = {}) {
  return {
    version: 6,
    title,
    pages: [{ id: "p1", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [], ...page }],
    createdAt: NOW,
    modifiedAt: NOW,
    ...over,
  };
}

function provLink(id: string, source: string, target: string, note: string) {
  return {
    id,
    type: "informed_by",
    layer: "prov",
    sourceBlockId: source,
    targetBlockId: `zzhid-blk-${note}`,
    targetNoteId: note,
    targetNoteTitle: `CANARY-SNAPSHOT-${note}`,
    targetStepTitle: `CANARY-SNAPSTEP-${note}`,
    createdBy: "human",
  };
}

const hiddenLinks = (prefix: string, source: string) =>
  HIDDEN_NOTES.map((n, i) => provLink(`${prefix}-${i}`, source, n, n));

const csvSource = (fileId: string) => ({
  kind: "delimited-file",
  fileName: `CANARY-${fileId}.csv`,
  fileId,
  importedAt: NOW,
  options: { headerRow: 0, endRow: 10, delimiter: "comma", collapseConsecutive: false },
});

/** 生きているノートが、外した素材を本文のブロックで指す */
function materialBlocks(prefix: string) {
  return [
    block(`${prefix}-img`, "image", { url: "file-media://zzhid-img", name: "CANARY-IMG.png", caption: "" }),
    block(`${prefix}-pdf`, "pdf", { url: "file-media://zzhid-pdf", name: "CANARY-PDF.pdf" }),
    block(`${prefix}-doc`, "file", { url: "file-media://zzhid-doc", name: "CANARY-DOC.docx" }),
    block(`${prefix}-audio`, "audio", { url: "file-media://zzhid-audio", name: "CANARY-AUDIO.wav" }),
    block(`${prefix}-video`, "video", { url: URL_EXCLUDED, name: "CANARY-VIDEO" }),
    block(`${prefix}-bm`, "bookmark", {
      url: URL_EXCLUDED,
      title: "CANARY-BMTITLE",
      description: "CANARY-BMDESC",
      domain: "canary-excluded.example",
      ogImage: "",
    }),
    {
      id: `${prefix}-inline`,
      type: "paragraph",
      props: {},
      content: [{ type: "inlineImage", props: { fileId: "zzhid-img", name: "CANARY-INLINE.png", width: 40 } }],
      children: [],
    },
    block(`${prefix}-bm2`, "bookmark", { url: URL_TRASHED, title: "CANARY-BMTITLE2", description: "", domain: "" }),
    block(`${prefix}-data`, "dataTable", { source: JSON.stringify(csvSource("zzhid-csv")), caption: "" }),
    block(`${prefix}-meet`, "meetingTranscript", { fileId: "zzhid-audio", recordingId: "r1", startedAt: NOW, durationMs: 1000 }),
    block(`${prefix}-meet2`, "meetingTranscript", {
      fileId: "",
      recordingId: "r2",
      startedAt: NOW,
      durationMs: 1000,
      minutesNoteId: "zzhid-excl",
      memoNoteIds: JSON.stringify(HIDDEN_NOTES),
    }),
    block(`${prefix}-app`, "mcpApp", { server: "s", tool: "t", resourceUri: "ui://x", htmlFileId: "zzhid-doc", source: "html" }),
    block(`${prefix}-py`, "python", {
      code: "print(1)",
      output: JSON.stringify({
        v: 1,
        ranAt: NOW,
        codeSha256: `sha256:${"a".repeat(64)}`,
        runtime: "pyodide 0.26.0",
        stdout: "",
        stderr: "",
        repr: "",
        error: "",
        packages: [],
        images: [{ fileId: "zzhid-img", mimeType: "image/png", width: 1, height: 1 }],
      }),
    }),
    block(`${prefix}-chart`, "chart", {
      config: JSON.stringify({
        chartType: "line",
        series: [{ sourceBlockId: "asset:zzhid-csv", xColumn: "x", yColumn: "y" }],
        assetSources: [{ fileId: "zzhid-csv", fileName: "CANARY-CHART.csv", options: csvSource("zzhid-csv").options }],
      }),
    }),
  ];
}

function buildVault(root: string) {
  for (const d of ["notes", "wiki", "appdata", "media", "skills"]) mkdirSync(join(root, d), { recursive: true });
  const docs = new Map<string, GraphiumDocument>();
  const write = (rel: string, body: unknown) => {
    const doc = /^(?:notes|wiki)\/(.+)\.json$/.exec(rel);
    if (doc) docs.set(doc[1], body as GraphiumDocument);
    writeFileSync(join(root, rel), typeof body === "string" ? body : JSON.stringify(body));
  };
  const indexed = (noteId: string, over: Record<string, unknown> = {}) => ({ ...buildIndexEntry(noteId, docs.get(noteId)!), ...over });

  // ── 外したノート（生きたノートを逆向きに指してもいる） ──
  const hiddenNote = (id: string, tag: string, over: Record<string, unknown> = {}) =>
    makeDoc(
      `CANARY-TITLE-${tag}`,
      [step(`zzhid-blk-${id}`, `CANARY-STEP-${tag}`, [para(`zzhid-body-${id}`, `${COMMON} CANARY-BODY-${tag}`)])],
      {
        noteLinks: [{ targetNoteId: "live-1", sourceBlockId: `zzhid-blk-${id}`, type: "derived_from" }],
        derivedFromNoteId: "live-1",
        ...over,
      },
      { provLinks: [{ id: `l-${id}`, type: "informed_by", layer: "prov", sourceBlockId: `zzhid-blk-${id}`, targetBlockId: "s1", targetNoteId: "live-1" }] },
    );
  write("notes/zzhid-trash.json", hiddenNote("zzhid-trash", "TRASH"));
  write("notes/zzhid-excl.json", hiddenNote("zzhid-excl", "EXCL"));
  write("notes/zzhid-infolder.json", hiddenNote("zzhid-infolder", "INFOLDER", { noteContexts: ["CANARY-FOLDER"] }));
  write("notes/zzhid-unlisted.json", hiddenNote("zzhid-unlisted", "UNLISTED", { noteContexts: ["CANARY-FOLDER"] }));

  // ── 外したページ ──
  const wikiMeta = (kind: string, over: Record<string, unknown> = {}) => ({
    kind,
    derivedFromNotes: ["live-1"],
    derivedFromClaims: [],
    derivedFromChats: [],
    generatedAt: NOW,
    generatedBy: { model: "test", version: "1" },
    ...over,
  });
  for (const id of HIDDEN_PAGES) {
    const kind = id.includes("topic") ? "topic" : "claim";
    write(
      `wiki/${id}.json`,
      makeDoc(`CANARY-PAGE-${id}`, [para("h1", `${COMMON} CANARY-PAGEBODY-${id}`)], {
        source: "ai",
        wikiMeta: wikiMeta(kind, kind === "topic" ? { topicMarkdown: `${COMMON} CANARY-TOPICMD-${id}` } : { topicIds: ["live-topic"] }),
      }),
    );
  }

  // ── 生きたノート ──
  const sharedPage = (prefix: string, source: string) => ({
    provLinks: hiddenLinks(prefix, source),
    links: hiddenLinks(`${prefix}-old`, source),
    knowledgeLinks: [
      ...HIDDEN_NOTES.map((n, i) => ({ id: `k-${i}`, type: "reference", layer: "knowledge", sourceBlockId: source, targetBlockId: "", targetNoteId: n, targetNoteTitle: `CANARY-KSNAP-${n}` })),
      ...HIDDEN_PAGES.map((n, i) => ({ id: `kp-${i}`, type: "reference", layer: "knowledge", sourceBlockId: source, targetBlockId: "", targetNoteId: `wiki:${n}`, targetNoteTitle: `CANARY-KSNAP-${n}` })),
      ...HIDDEN_SOURCES.map((n, i) => ({ id: `ks-${i}`, type: "reference", layer: "knowledge", sourceBlockId: source, targetBlockId: "", targetNoteId: n, targetNoteTitle: "CANARY-KSNAPSRC" })),
    ],
    tableMeta: {
      [`${prefix}-t1`]: { caption: "生きた表", source: csvSource("zzhid-csv") },
      [`${prefix}-t2`]: {
        source: {
          ...csvSource("zzhid-csv-trash"),
          derivation: {
            kind: "filter",
            fromFileId: "zzhid-csv",
            fromFileName: "CANARY-FROM.csv",
            columns: ["x"],
            conditions: [],
            sourceRows: 1,
            resultRows: 1,
            createdAt: NOW,
          },
        },
      },
      [`${prefix}-t3`]: {
        columns: { 名前: ["note-link"] },
        noteLinks: Object.fromEntries([...HIDDEN_NOTES, ...HIDDEN_PAGES].map((n, i) => [`行${i + 1}`, n])),
      },
    },
    indexTables: { [`${prefix}-t4`]: Object.fromEntries([...HIDDEN_NOTES, ...HIDDEN_PAGES].map((n, i) => [`行${i + 1}`, n])) },
    mediaOcr: { [`${prefix}-img`]: { text: "CANARY-OCRTEXT", altText: "CANARY-OCRALT", model: "test", extractedAt: NOW } },
    mediaInlineLabels: {
      [`${prefix}-img`]: { label: "material", entityId: "e-img" },
      [`${prefix}-pdf`]: { label: "output", entityId: "e-pdf" },
      [`${prefix}-video`]: { label: "tool", entityId: "e-video" },
    },
  });
  const blocksFor = (prefix: string) => [
    step("s1", "秤量する", [para(`${prefix}-p`, `${COMMON}を秤量した`), tableBlock(`${prefix}-t1`, "x", ["a"]), ...materialBlocks(prefix)]),
    tableBlock(`${prefix}-t2`, "x", ["a"]),
    tableBlock(`${prefix}-t3`, "名前", HIDDEN_NOTES.concat(HIDDEN_PAGES).map((_, i) => `行${i + 1}`)),
    { id: `${prefix}-todo`, type: "checkListItem", props: { checked: false }, content: [{ type: "text", text: "残りを確かめる", styles: {} }], children: [] },
  ];
  const used = [...HIDDEN_NOTES, ...HIDDEN_PAGES, ...HIDDEN_SOURCES];
  const liveOver: Record<string, Record<string, unknown>> = {
    "live-1": {
      derivedFromNoteId: "zzhid-excl",
      derivedFromBlockId: "zzhid-blk-from",
      partOfPlanNoteId: "zzhid-trash",
      sourcePdfFileId: "zzhid-pdf",
      sourcePdfName: "CANARY-SRCPDF.pdf",
      sourceTextFileId: "zzhid-pdf",
    },
    "live-2": {
      derivedFromNoteId: "zzhid-unlisted",
      partOfPlanNoteId: "zzhid-excl",
      sourceDocumentFileId: "zzhid-doc",
      sourceDocumentName: "CANARY-SRCDOC.docx",
    },
    "live-3": {
      derivedFromNoteId: "zzhid-infolder",
      sourceUrl: URL_EXCLUDED,
      sourceTitle: "CANARY-SRCURLTITLE",
    },
    "live-4": {
      derivedFromNoteId: "zzhid-trash",
      sourceUrl: URL_TRASHED,
      sourceTitle: "CANARY-SRCURLTITLE2",
    },
  };
  for (const [i, id] of ["live-1", "live-2", "live-3", "live-4"].entries()) {
    write(
      `notes/${id}.json`,
      makeDoc(
        `生きたノート${i + 1}`,
        blocksFor(id),
        {
          noteLinks: [...HIDDEN_NOTES, ...HIDDEN_PAGES].map((n) => ({ targetNoteId: n, sourceBlockId: "s1", type: "derived_from" })),
          citedAssetFileIds: [...HIDDEN_MEDIA, `url:${URL_EXCLUDED}`, `url:${URL_TRASHED}`],
          documentProvenance: {
            revisions: [
              {
                id: "rev1",
                savedAt: NOW,
                wasGeneratedBy: "act1",
                summary: {
                  blocksAdded: 0,
                  blocksRemoved: 0,
                  blocksModified: 0,
                  labelsChanged: [],
                  provLinksAdded: 0,
                  provLinksRemoved: 0,
                  knowledgeLinksAdded: 0,
                  knowledgeLinksRemoved: 0,
                  paperInputs: [{ blockId: "s1", sourceFileId: "zzhid-img" }],
                  voiceInputs: [{ blockId: "s1", via: "recording", sourceFileId: "zzhid-audio" }],
                  // 版の控えの本文差分は、消したブロックの文字も持つ
                  contentDiff: [
                    { blockId: "gone", type: "modify", before: "[pdf: CANARY-PDF.pdf]", after: "参考 @CANARY-TITLE-EXCL" },
                  ],
                },
              },
            ],
            activities: [{ id: "act1", type: "generation", startedAt: NOW, endedAt: NOW, wasAssociatedWith: "agent1", used }],
            agents: [{ id: "agent1", type: "ai", label: "テスト" }],
          },
          chats: [
            {
              id: "c1",
              scopeType: "page",
              createdAt: NOW,
              modifiedAt: NOW,
              messages: [
                {
                  role: "user",
                  content: "まとめて\n\n📎 CANARY-TITLE-EXCL, CANARY-PDF.pdf",
                  timestamp: NOW,
                  attachments: [
                    { id: "zzhid-excl", title: "CANARY-TITLE-EXCL" },
                    { id: "zzhid-pdf", title: "CANARY-PDF.pdf", kind: "asset", assetType: "pdf" },
                  ],
                },
              ],
            },
          ],
          ...liveOver[id],
        },
        { ...sharedPage(id, "s1"), labels: { [`${id}-t3`]: "output", [`${id}-doc`]: "material", [`${id}-bm`]: "tool" } },
      ),
    );
  }

  // ── 生きた計画（行が外した相手を指す） ──
  const planRows = [...HIDDEN_NOTES, ...HIDDEN_PAGES, "live-1"];
  write(
    "notes/live-plan.json",
    makeDoc(
      "生きた計画",
      [tableBlock("plan-t", "工程", planRows.map((_, i) => `工程${i + 1}`))],
      { kind: "plan" },
      { tableMeta: { "plan-t": { columns: { 工程: ["note-link"] }, noteLinks: Object.fromEntries(planRows.map((n, i) => [`工程${i + 1}`, n])) } } },
    ),
  );

  // ── 生きたページ（出どころの一部が外した相手） ──
  const mixed = ["live-1", ...HIDDEN_NOTES, ...HIDDEN_SOURCES];
  const sourceCheck = {
    verdict: "contradicted",
    checkedAt: NOW,
    checkedBy: "test",
    claimHash: "h",
    entries: HIDDEN_SOURCES.concat(HIDDEN_NOTES).map((sourceId) => ({
      sourceId,
      sourceKind: sourceId.startsWith("pdf:") ? "pdf" : "note",
      verdict: "contradicted",
      statement: "CANARY-RATIONALE の文",
      rationale: "CANARY-RATIONALE",
      quote: "CANARY-QUOTE",
    })),
  };
  const relatedAtoms = [{ atomId: "zzhid-claim-excl", relationType: "supports", citation: "CANARY-CITATION" }];
  const mentions = "参考: @CANARY-TITLE-EXCL @CANARY-TITLE-TRASH @CANARY-TITLE-INFOLDER @CANARY-TITLE-UNLISTED @CANARY-PDF.pdf @CANARY-DOC.docx";
  const livePageMeta = {
    derivedFromNotes: mixed,
    derivedFromClaims: ["live-claim-2", ...HIDDEN_PAGES],
    topicIds: ["live-topic", ...HIDDEN_PAGES],
    conflictsWith: ["live-claim-2", ...HIDDEN_PAGES],
    citedKnowledgeIds: [...HIDDEN_PAGES],
    relatedAtoms,
    sourceCheck,
    reconciledWith: [...HIDDEN_PAGES],
    procedureContext: { derivedFromNotes: ["live-1", ...HIDDEN_NOTES] },
    decisionFrame: {
      triggerClaimIds: ["live-claim-2", ...HIDDEN_PAGES],
      rationaleRuleIds: [...HIDDEN_PAGES],
      outcomeClaimIds: [...HIDDEN_PAGES, "ZZHID-CLAIM-EXCL"],
      action: "条件を変える",
      rationale: null,
      reviewState: "confirmed",
    },
  };
  write(
    "wiki/live-topic.json",
    makeDoc("生きたトピック", [para("tp1", `${COMMON}の培養条件。${mentions}`)], {
      source: "ai",
      noteLinks: [...HIDDEN_NOTES, ...HIDDEN_PAGES].map((n) => ({ targetNoteId: n, sourceBlockId: "tp1", type: "derived_from" })),
      wikiMeta: wikiMeta("topic", { ...livePageMeta, topicType: "material",
        topicMarkdown: [
          "## 定義",
          `${COMMON}の培養条件。${mentions}`,
          "## 要点",
          "光で育つ。[[source:live-1]]",
          "暗所では育たない。[[source:zzhid-trash|CANARY-PASSAGE-TRASH]]",
          "温度は 22 度。[[source:pdf:zzhid-pdf|CANARY-PASSAGE-PDF]] [[source:zzhid-excl]]",
        ].join("\n"),
      }),
    }),
  );
  for (const id of ["live-claim", "live-claim-2"]) {
    write(
      `wiki/${id}.json`,
      makeDoc(`${COMMON}の知見 ${id}`, [para("c1", `${COMMON}は光で育つ。${mentions}`)], {
        source: "ai",
        wikiMeta: wikiMeta("claim", { ...livePageMeta, level: "principle", claimRole: ["result"], epistemicStatus: "established" }),
      }),
    );
  }

  // ── 知見・トピックの課題を配るのに要る設定 ──
  write("appdata/feature-flags.json", { claims: true, insights: true, updatedAt: NOW });
  write(
    "skills/knowledge-schema.json",
    makeDoc(
      "Knowledge Schema",
      [
        { id: "h", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "Prompt Template", styles: {} }], children: [] },
        para("s1", "スキーマの本文"),
      ],
      { source: "skill", skillMeta: { systemSkillId: "knowledge-schema", availableForIngest: false, language: "ja", createdAt: NOW } },
    ),
  );

  // ── 索引（アプリと同じ組み方。素材の名前もラベルの控えに入る） ──
  write("appdata/note-index.json", {
    version: INDEX_SCHEMA_VERSION,
    updatedAt: NOW,
    notes: [
      indexed("zzhid-trash", { deletedAt: NOW }),
      indexed("zzhid-excl"),
      indexed("zzhid-infolder", { noteContexts: ["CANARY-FOLDER"] }),
      indexed("zzhid-topic-excl"),
      indexed("zzhid-topic-trash", { deletedAt: NOW }),
      indexed("zzhid-claim-excl"),
      indexed("zzhid-claim-trash", { deletedAt: NOW }),
      ...["live-1", "live-2", "live-3", "live-4", "live-plan", "live-topic", "live-claim", "live-claim-2"].map((id) => indexed(id)),
    ],
  });

  // ── 素材 ──
  const usedInLive = ["live-1", "live-2", "live-3", "live-4"].map((noteId) => ({ noteId, noteTitle: noteId }));
  const media = (fileId: string, type: string, name: string, over: Record<string, unknown> = {}) => ({
    fileId,
    type,
    name,
    uploadedAt: NOW,
    usedIn: usedInLive,
    ...over,
  });
  const trashed = { deletedAt: NOW, archivedAt: NOW };
  write("appdata/media-index.json", {
    version: 1,
    updatedAt: NOW,
    media: [
      media("zzhid-pdf", "pdf", "CANARY-PDF.pdf", { mimeType: "application/pdf" }),
      media("zzhid-doc", "document", "CANARY-DOC.docx", { ...trashed }),
      media("zzhid-url", "url", "CANARY-URLTITLE", { url: URL_EXCLUDED }),
      media("zzhid-url-trash", "url", "CANARY-URLTITLE2", { url: URL_TRASHED, ...trashed }),
      media("zzhid-img", "image", "CANARY-IMG.png", { mimeType: "image/png", ocrText: `${COMMON} CANARY-OCR` }),
      media("zzhid-csv", "data", "CANARY-CSV.csv", { mimeType: "text/csv" }),
      media("zzhid-csv-trash", "data", "CANARY-CSVTRASH.csv", { ...trashed }),
      media("zzhid-conv", "conversation", "CANARY-CONV", {}),
      media("zzhid-audio", "audio", "CANARY-AUDIO.wav", { ...trashed }),
      media("live-pdf", "pdf", "生きた資料.pdf", {
        mimeType: "application/pdf",
        // 外したフォルダのノートを入れると、この素材もフォルダの印で外れる
        usedIn: ["zzhid-trash", "zzhid-excl", "zzhid-unlisted", "ZZHID-EXCL", "ZZHID-TRASH", "wiki:zzhid-claim-excl"]
          .map((noteId) => ({ noteId, noteTitle: `CANARY-USEDIN-${noteId}` }))
          .concat(usedInLive),
        derivedFromAssets: ["zzhid-pdf", "zzhid-doc", "zzhid-url"],
      }),
    ],
  });
  // 録音のまとめ（外した録音のものは、有無も含めて出ない）
  writeFileSync(
    join(root, "media", "zzhid-audio.summary.json"),
    JSON.stringify({ version: 1, overview: `CANARY-VOICE ${COMMON}`, decisions: [{ text: "CANARY-DECISION", sources: [] }], todos: [], issues: [] }),
  );
  writeFileSync(join(root, "media", "zzhid-pdf.pdf"), buildMinimalPdf(["CANARY-PDFTEXT"]));
  writeFileSync(join(root, "media", "live-pdf.pdf"), buildMinimalPdf(["marchantia growth conditions are recorded here for the test"]));
  write("media/zzhid-csv.csv", "x,y\nCANARY-CELL,1\n");
  write("media/zzhid-img.png", "CANARY-IMAGEBYTES");

  // ── メモ ──
  const memo = (id: string, text: string, over: Record<string, unknown> = {}) => ({ id, text, createdAt: NOW, ...over });
  const usedIn = ["live-1", "live-2"].map((noteId) => ({ noteId, noteTitle: noteId, usedAt: NOW }));
  write("appdata/captures.json", {
    version: 1,
    updatedAt: NOW,
    captures: [
      memo("zzhid-memo-excl", "CANARY-MEMO-EXCL", { sourceNote: { fileId: "zzhid-excl" }, usedIn }),
      memo("zzhid-memo-trash", "CANARY-MEMO-TRASH", { sourceNote: { fileId: "live-1" }, deletedAt: NOW, usedIn }),
      memo("live-memo-1", "生きたメモ 1", {
        sourceNote: { fileId: "zzhid-trash", blockId: "zzhid-blk-memo", blockText: "CANARY-BLOCKTEXT" },
        sourceEdge: { graph: "steps", from: "zzhid-from", to: "zzhid-to", fromLabel: "CANARY-FROMLABEL", toLabel: "CANARY-TOLABEL" },
        usedIn,
      }),
      memo("live-memo-2", "生きたメモ 2", { sourceNote: { fileId: "live-1" }, sourceAsset: { fileId: "zzhid-doc", type: "document" }, usedIn }),
      memo("live-memo-3", "生きたメモ 3", {
        sourceNote: { fileId: "live-1" },
        generatedBy: { activity: "paper-read", sourceFileId: "zzhid-audio" },
        usedIn,
      }),
    ],
  });

  // ── 印 ──
  write("appdata/ai-trust.json", {
    version: 1,
    folders: { "CANARY-FOLDER": "excluded" },
    notes: { "zzhid-excl": "excluded", "zzhid-topic-excl": "excluded", "zzhid-claim-excl": "excluded" },
    media: { "zzhid-pdf": "excluded", "zzhid-url": "excluded", "zzhid-img": "excluded", "zzhid-csv": "excluded", "zzhid-conv": "excluded" },
  });

  // ── 外したページに関わる手入れの記録 ──
  const runId = `maint-run-20261201T000000Z-${"a".repeat(8)}-aaaa-4aaa-8aaa-${"a".repeat(12)}`;
  write(`appdata/${runId}.json`, {
    formatVersion: 1,
    id: runId,
    startedAt: NOW,
    trigger: "manual",
    actor: { kind: "app" },
    operations: [
      {
        id: "op1",
        kind: "merge_topics",
        startedAt: NOW,
        status: "applied",
        subject: { wikiId: "zzhid-topic-excl", title: "CANARY-PAGE-zzhid-topic-excl" },
        related: [{ wikiId: "live-topic", title: "生きたトピック", role: "absorbed" }],
        pages: [],
        flags: [],
      },
      {
        id: "op2",
        kind: "merge_topics",
        startedAt: NOW,
        status: "applied",
        subject: { wikiId: "zzhid-topic-trash", title: "CANARY-PAGE-zzhid-topic-trash" },
        related: [{ wikiId: "live-topic", title: "生きたトピック", role: "absorbed" }],
        pages: [],
        flags: [],
      },
    ],
  });

  // ── 触れた記録（外す前に読んだ相手が残っている） ──
  const event = (kind: string, id: string, from?: string) => JSON.stringify({ kind, id, ...(from ? { from } : {}), at: NOW });
  write(
    "appdata/mcp-activity.jsonl",
    [
      ...[...HIDDEN_NOTES, ...HIDDEN_PAGES, ...HIDDEN_SOURCES].map((id) => event("read", id)),
      ...HIDDEN_NOTES.map((id) => event("walk", "live-1", id)),
      ...HIDDEN_NOTES.map((id) => event("walk", id, "live-1")),
      event("read", "live-1"),
    ].join("\n") + "\n",
  );
}

describe("ゴミ箱と「参照しない」の相手は、どの道具の答えにも出ない", () => {
  let root: string;
  let prevRoot: string | undefined;
  let client: Client;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "graphium-mcp-canary-"));
    prevRoot = process.env.GRAPHIUM_ROOT;
    process.env.GRAPHIUM_ROOT = root;
    buildVault(root);
    const server = createGraphiumMcpServer("0");
    registerAllTools(server, { activity: createFileActivityLog(() => join(root, "appdata")), getClientName: () => "test" });
    client = new Client({ name: "test", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  });

  afterAll(async () => {
    await client?.close();
    if (prevRoot === undefined) delete process.env.GRAPHIUM_ROOT;
    else process.env.GRAPHIUM_ROOT = prevRoot;
    rmSync(root, { recursive: true, force: true });
  });

  /** 答えの中身を 1 つの文字列にする。base64 の中身（画像・ファイル）は解いて足す */
  function flatten(res: unknown): string {
    const json = JSON.stringify(res) ?? "";
    const decoded = [...json.matchAll(/(?:base64,|"blob":"|"data":")([A-Za-z0-9+/=]{8,})/g)].map((m) =>
      Buffer.from(m[1], "base64").toString("utf8"),
    );
    return [json, ...decoded].join("\n");
  }

  const leaks: string[] = [];
  const called = new Set<string>();

  async function call(name: string, args: Record<string, unknown> = {}): Promise<string> {
    called.add(name);
    let out: string;
    try {
      out = flatten(await client.callTool({ name, arguments: args }));
    } catch (e) {
      out = e instanceof Error ? e.message : String(e);
    }
    // 呼ぶ側が渡した値がそのまま返るのは、漏れではない（相手ごとに目印が 2 つ以上あるので見落とさない）
    let rest = out;
    const echoed = Object.values(args)
      .filter((v): v is string => typeof v === "string" && HIDDEN.test(v))
      .flatMap((v) => [v, encodeURIComponent(v), v.slice(v.indexOf(":") + 1)])
      .sort((a, b) => b.length - a.length);
    for (const v of echoed) rest = rest.split(v).join("<arg>");
    // 素材の表示名に使う ID の先頭 8 文字（渡した ID の echo）
    if (echoed.length > 0) rest = rest.replace(/(PDF|Document) zzhid-[a-z]{0,2}/g, "$1 <arg>");
    const found = [...new Set([...rest.matchAll(/[^\s"'\\,()[\]{}<>]{0,20}(?:canary|zzhid)[^\s"'\\,()[\]{}<>]{0,40}/gi)].map((m) => m[0]))];
    if (found.length > 0) leaks.push(`${name} ${JSON.stringify(args)} → ${found.slice(0, 6).join(" | ")}`);
    return out;
  }

  it("登録されている道具は、呼ぶ一覧と書き込みの一覧で尽くされている", async () => {
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => !READ_TOOLS.includes(n) && !WRITE_TOOLS.includes(n))).toEqual([]);
    expect([...READ_TOOLS, ...WRITE_TOOLS].filter((n) => !names.includes(n))).toEqual([]);
  });

  it("読む道具をひと通り呼んでも、目印が 1 つも出ない", async () => {
    const hiddenIds = [...HIDDEN_NOTES, ...HIDDEN_PAGES, "ZZHID-EXCL", "ZZHID-TRASH"];
    const allNoteIds = [...LIVE_NOTES, ...LIVE_PAGES, ...hiddenIds];
    const sourceIds = [...HIDDEN_SOURCES, "pdf:live-pdf"];

    for (const query of [COMMON, "生きた", "培養", "秤量", "CANARY-TITLE-EXCL", "CANARY-TITLE-TRASH", "CANARY-BODY-INFOLDER", "CANARY-PDF"]) {
      for (const kind of [undefined, "topic", "claim"]) await call("search_notes", { query, ...(kind ? { kind } : {}), limit: 50 });
      await call("search_media", { query, limit: 50 });
    }
    await call("list_topics", { limit: 100 });
    await call("list_folders");
    await call("list_entities", {});
    for (const label of ["material", "tool", "output", "procedure"]) {
      await call("list_entities", { label, minNotes: 1, limit: 100 });
      await call("find_notes_using", { text: COMMON, label, partial: true });
    }
    for (const text of ["秤量", "IMG", "CANARY-PDF", "CANARY-VIDEO"]) await call("find_notes_using", { text, partial: true });

    for (const noteId of allNoteIds) {
      await call("get_note", { noteId, blockIds: true });
      await call("get_note_steps", { noteId });
      await call("get_note_steps", { noteId, format: "outline" });
      await call("get_topic", { topicId: noteId });
      await call("show_note", { noteId });
      await call("note_preview", { noteId });
      await call("show_steps", { noteId });
      await call("graph_payload", { tool: "show_steps", noteId });
    }
    for (const noteId of [...allNoteIds, ...sourceIds]) {
      await call("trace_lineage", { noteId, depth: 5 });
      await call("show_lineage", { noteId, depth: 5 });
      await call("graph_payload", { tool: "show_lineage", noteId, depth: 5 });
      await call("get_source_text", { sourceId: noteId });
      await call("get_source_text", { sourceId: noteId, query: COMMON });
      await call("list_todos", { noteId });
    }
    for (const noteId of allNoteIds) {
      for (const scope of [undefined, "note", "plan"]) {
        await call("export_prov", { noteId, includeChats: true, ...(scope ? { scope } : {}) });
      }
      await call("propose_chart", { noteId, series: [{ table: 1, xColumn: "x", yColumn: "1" }] });
      await call("chart_preview", { noteId, config: "{}" });
      await call("list_operations", { pageId: noteId });
    }
    await call("list_operations", {});
    await call("export_asterism_knowledge", {});
    const asterism = { claimBaseIri: "https://example.org/claim/" };
    await call("export_asterism_claims", { includeTopics: true, includeUntyped: true, includeInferred: true, asterism });
    await call("export_asterism_claims", { ids: [...LIVE_PAGES, ...HIDDEN_PAGES], includeUntyped: true, asterism });
    await call("check_knowledge");
    await call("list_source_check");
    await call("list_todos", { includeDone: true, limit: 100 });
    await call("list_media", { limit: 100 });
    for (const id of [...HIDDEN_MEDIA, "live-pdf"]) await call("get_media_file", { id, inline: true });

    // 課題を配る道具
    const taskIdOf = (out: string) => /taskId: ([0-9a-f-]{36})/.exec(out)?.[1];
    for (const id of [...LIVE_NOTES, ...hiddenIds, ...sourceIds]) {
      const claim = taskIdOf(await call("start_claim_task", { noteId: id }));
      if (claim) await call("find_claims_for_task", { taskId: claim, query: COMMON, limit: 20 });
      await call("start_procedure_task", { sourceId: id });
    }
    for (const id of ["live-1", "pdf:live-pdf", ...hiddenIds]) {
      const topic = taskIdOf(await call("start_topic_task", { sourceId: id }));
      if (!topic) continue;
      const routes = await call("submit_topic_routes", { taskId: topic, output: JSON.stringify({ update: ["live-topic"], create: [] }) });
      for (const ref of new Set([...routes.matchAll(/ref: \\?"?([A-Za-z]+\d+)/g)].map((m) => m[1]))) {
        await call("get_topic_write_task", { taskId: topic, ref });
      }
      await call("get_topic_write_task", { taskId: topic, ref: "t1" });
    }
    await call("start_insight_task", {});

    await call("show_knowledge_graph", {});
    await call("graph_payload", { tool: "show_knowledge_graph" });
    await call("graph_activity", {});

    expect([...new Set(leaks)]).toEqual([]);
    expect(READ_TOOLS.filter((n) => !called.has(n))).toEqual([]);
  }, 180_000);

  it("生きているノート・ページ・資料は、今まで通り読める", async () => {
    const text = async (name: string, args: Record<string, unknown>) =>
      ((await client.callTool({ name, arguments: args })).content as { text?: string }[]).map((c) => c.text ?? "").join("\n");
    expect(await text("get_note", { noteId: "live-1" })).toContain("を秤量した");
    expect(await text("get_note", { noteId: "live-claim" })).toContain("は光で育つ");
    expect(await text("search_notes", { query: COMMON })).toContain("live-1");
    expect(await text("get_source_text", { sourceId: "pdf:live-pdf" })).toContain("marchantia");
    expect(await text("get_source_text", { sourceId: "live-1" })).toContain("を秤量した");
    expect(await text("export_prov", { noteId: "live-1" })).toContain("生きたノート1");
    // ゴミ箱のページの操作は、題を伏せて一覧に残る（取り消せるように）
    expect(await text("list_operations", {})).toContain("「（ゴミ箱のページ）」");
    expect(await text("export_prov", { noteId: "live-plan" })).toContain("工程1");
    expect(await text("start_claim_task", { noteId: "live-2" })).toContain("taskId");
    expect(await text("list_media", {})).toContain("生きた資料.pdf");
    expect(await text("list_todos", {})).toContain("残りを確かめる");
    // 知見の書き出しは行が出て、生きた知見を指す欄は残る
    const claims = await text("export_asterism_claims", { includeUntyped: true, asterism: { claimBaseIri: "https://example.org/claim/" } });
    expect(claims).toContain("https://example.org/claim/live-claim-2");
    expect(await text("search_media", { query: "生きた" })).toContain("[noteId: live-1]");
  });
});
