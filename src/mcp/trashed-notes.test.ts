// ゴミ箱に入れたノートが、MCP の道具から（ID の大文字小文字を変えても）返らないことの回帰テスト。
// 道具は本番と同じ登録関数で組み、ハンドラを直接呼ぶ。実 vault には触らない。

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildIndexEntry, INDEX_SCHEMA_VERSION } from "../features/navigation/index-file";
import type { GraphiumDocument } from "../lib/document-types";
import { registerAppTools } from "./app-tools";
import { registerChartOfferTools } from "./chart-offer";
import { registerClaimTools } from "./claim-tools";
import { registerNoteRevisionOfferTool } from "./note-revision-offer";
import { registerProcedureTools } from "./procedure-tools";
import { registerReadTools } from "./read-tools";
import { resetSearchIndex } from "./search";
import { loadSkillsFor } from "./skill-loader";
import { resetMediaIndexCache } from "./sources";
import { registerTools } from "./tools";
import { registerTopicTools } from "./topic-tools";
import { resetTrustCache } from "./trust";
import { registerSourceDateTool } from "./upkeep/source-date";
import { isNoteTrashed, readNote, readNoteIncludingTrashed } from "./vault";

const TRASHED = "zz-trashed";
const NOW = "2026-12-01T00:00:00.000Z";
const SECRETS = ["SECRETTITLE", "SECRETBODY", "SECRETSTEP", "SECRETMATERIAL", "SECRETTODO", "SECRETFOLDER"];

let root: string;
const originalRoot = process.env.GRAPHIUM_ROOT;
const p = (...s: string[]) => join(root, ...s);
type Handler = (args: Record<string, unknown>) => Promise<unknown>;
let tools: Map<string, Handler>;

const text = (t: string) => [{ type: "text", text: t, styles: {} }];
const block = (id: string, type: string, t: string, children: unknown[] = []) => ({
  id,
  type,
  props: {},
  content: text(t),
  children,
});

function note(title: string, blocks: unknown[], extra: Record<string, unknown> = {}): GraphiumDocument {
  return {
    version: 2,
    title,
    pages: [{ id: "main", title, blocks, labels: {}, provLinks: [], knowledgeLinks: [] }],
    source: "human",
    createdAt: NOW,
    modifiedAt: NOW,
    ...extra,
  } as unknown as GraphiumDocument;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mcp-trashed-"));
  process.env.GRAPHIUM_ROOT = root;
  for (const d of ["notes", "wiki", "appdata", "media", "skills"]) mkdirSync(p(d), { recursive: true });

  const trashed = note(
    "SECRETTITLE 共通語",
    [
      block("s1", "step", "SECRETSTEP 共通語", [block("p1", "paragraph", "SECRETBODY 共通語")]),
      block("c1", "checkListItem", "SECRETTODO"),
    ],
    { noteContexts: ["SECRETFOLDER"] },
  );
  const live = note("生きたノート 共通語", [block("p2", "paragraph", "ふつうの本文 共通語")], {
    derivedFromNoteId: TRASHED,
    noteLinks: [{ id: "l1", sourceBlockId: "p2", targetNoteId: TRASHED, type: "reference" }],
  });
  const topic = note("トピック 共通語", [block("p3", "paragraph", "トピックの本文")], {
    source: "ai",
    wikiMeta: {
      kind: "topic",
      derivedFromNotes: [TRASHED, "alive"],
      sourceCheck: {
        verdict: "contradicted",
        claimHash: "h",
        entries: [{ sourceId: TRASHED, verdict: "contradicted", quote: "SECRETBODY", statement: "文" }],
      },
    },
  });
  writeFileSync(p("notes", `${TRASHED}.json`), JSON.stringify(trashed));
  writeFileSync(p("notes", "alive.json"), JSON.stringify(live));
  writeFileSync(p("wiki", "topic1.json"), JSON.stringify(topic));
  writeFileSync(
    p("skills", "sk.json"),
    JSON.stringify(note("SECRETTITLE skill", [block("k1", "paragraph", "SECRETBODY")], { source: "skill" })),
  );

  const entry = buildIndexEntry(TRASHED, trashed);
  entry.inlineLabels = [{ blockId: "p1", label: "material", text: "SECRETMATERIAL" } as never];
  const skillEntry = { ...buildIndexEntry("sk", note("SECRETTITLE skill", [], { source: "skill" })), deletedAt: NOW };
  writeFileSync(
    p("appdata", "note-index.json"),
    JSON.stringify({
      version: INDEX_SCHEMA_VERSION,
      updatedAt: NOW,
      notes: [{ ...entry, deletedAt: NOW }, buildIndexEntry("alive", live), buildIndexEntry("topic1", topic), skillEntry],
    }),
  );
  writeFileSync(
    p("appdata", "media-index.json"),
    JSON.stringify({
      media: [
        {
          fileId: "m1",
          name: "図 共通語",
          type: "image",
          mimeType: "image/png",
          uploadedAt: NOW,
          usedIn: [{ noteId: TRASHED, noteTitle: "SECRETTITLE", blockId: "x" }],
        },
      ],
    }),
  );

  resetSearchIndex();
  resetTrustCache();
  resetMediaIndexCache();
  tools = new Map();
  const server = {
    registerTool: (name: string, _config: unknown, handler: Handler) => void tools.set(name, handler),
    registerResource: () => {},
  } as never;
  const ctx = { getClientName: () => "test-client" };
  registerTools(server, ctx);
  registerReadTools(server, ctx);
  registerAppTools(server, ctx);
  registerChartOfferTools(server, ctx);
  registerNoteRevisionOfferTool(server, ctx);
  registerProcedureTools(server, ctx);
  registerTopicTools(server, ctx);
  registerClaimTools(server, ctx);
  registerSourceDateTool(server, ctx);
});

afterEach(() => {
  resetSearchIndex();
  resetTrustCache();
  resetMediaIndexCache();
  rmSync(root, { recursive: true, force: true });
  if (originalRoot === undefined) delete process.env.GRAPHIUM_ROOT;
  else process.env.GRAPHIUM_ROOT = originalRoot;
});

const call = async (name: string, args: Record<string, unknown>) => {
  const handler = tools.get(name);
  if (!handler) throw new Error(`道具がありません: ${name}`);
  return JSON.stringify(await handler(args));
};

const expectNoSecrets = (out: string, label: string) => {
  for (const secret of SECRETS) expect(out, `${label}: ${secret}`).not.toContain(secret);
};

describe("ゴミ箱のノート", () => {
  it("読む入口で断る（表記違いの ID も同じ）。手入れ用の読み方は通る", () => {
    for (const id of [TRASHED, TRASHED.toUpperCase(), "Zz-Trashed"]) {
      expect(isNoteTrashed(id, root)).toBe(true);
      expect(readNote(id, root)).toBeNull();
    }
    expect(readNote("alive", root)?.title).toContain("生きたノート");
    expect(readNoteIncludingTrashed(TRASHED, root)?.title).toContain("SECRETTITLE");
  });

  it("ID を指定して読む道具は、どの表記でも中身を返さない", async () => {
    for (const id of [TRASHED, TRASHED.toUpperCase()]) {
      const cases: [string, Record<string, unknown>][] = [
        ["get_note", { noteId: id }],
        ["get_note_steps", { noteId: id }],
        ["get_note_steps", { noteId: id, format: "mermaid" }],
        ["export_prov", { noteId: id }],
        ["trace_lineage", { noteId: id }],
        ["show_note", { noteId: id }],
        ["note_preview", { noteId: id }],
        ["show_steps", { noteId: id }],
        ["show_lineage", { noteId: id }],
        ["graph_payload", { tool: "show_steps", noteId: id }],
        ["graph_payload", { tool: "show_lineage", noteId: id }],
        ["get_source_text", { sourceId: id }],
        ["get_source_text", { sourceId: id, query: "共通語" }],
        ["start_procedure_task", { sourceId: id }],
        ["start_topic_task", { sourceId: id }],
        ["start_claim_task", { noteId: id }],
        ["propose_chart", { noteId: id, chartType: "line", series: [{ table: 1, xColumn: "a", yColumn: "b" }] }],
        ["propose_note_revision", { noteId: id, title: "x" }],
        ["set_source_date", { items: [{ noteId: id, sourceDate: "2020" }] }],
      ];
      for (const [name, args] of cases) expectNoSecrets(await call(name, args), `${name}(${id})`);
    }
  });

  it("一覧・検索・つながりをたどる道具に、題・本文・ID が出ない", async () => {
    const cases: [string, Record<string, unknown>][] = [
      ["search_notes", { query: "共通語" }],
      ["find_notes_using", { text: "SECRET", partial: true }],
      ["list_entities", {}],
      ["list_folders", {}],
      ["list_topics", {}],
      ["get_topic", { topicId: "topic1" }],
      ["get_note", { noteId: "alive" }],
      ["get_note", { noteId: "topic1" }],
      ["get_note_steps", { noteId: "alive" }],
      ["trace_lineage", { noteId: "alive" }],
      ["trace_lineage", { noteId: "topic1" }],
      ["graph_payload", { tool: "show_lineage", noteId: "alive" }],
      ["graph_payload", { tool: "show_knowledge_graph" }],
      ["list_todos", {}],
      ["search_media", { query: "共通語" }],
      ["check_knowledge", {}],
      ["list_source_check", {}],
      ["export_asterism_knowledge", {}],
    ];
    for (const [name, args] of cases) {
      const out = await call(name, args);
      // find_notes_using は検索語をそのまま返すので、題などの固有の語で確かめる
      if (name === "find_notes_using") expect(out).not.toContain("SECRETTITLE");
      else expectNoSecrets(out, name);
      expect(out.toLowerCase(), `${name}: ID`).not.toContain(TRASHED);
    }
  });

  it("export_prov は、@ でつないだゴミ箱のノートの題も ID も出さない", async () => {
    const linking = note("つないだノート", [block("p9", "paragraph", "本文")]);
    linking.pages[0].knowledgeLinks = [
      { id: "k1", sourceBlockId: "p9", targetNoteId: TRASHED, targetNoteTitle: "SECRETTITLE", type: "reference" },
      { id: "k2", sourceBlockId: "p9", targetNoteId: "alive", targetNoteTitle: "生きたノート 共通語", type: "reference" },
    ] as never;
    writeFileSync(p("notes", "linking.json"), JSON.stringify(linking));
    const out = JSON.stringify(await tools.get("export_prov")!({ noteId: "linking" }));
    expect(out).not.toContain("SECRETTITLE");
    expect(out).not.toContain(TRASHED);
    // 生きている相手へのつながりは出る
    expect(out).toContain("alive");
  });

  it("export_prov の計画では、ゴミ箱の工程を使えない行として扱い、題を出さない", async () => {
    const plan = note("計画", [
      {
        id: "tbl",
        type: "table",
        props: {},
        content: { type: "tableContent", rows: [{ cells: [text("工程")] }, { cells: [text("混ぜる")] }] },
        children: [],
      },
    ], { kind: "plan" });
    plan.pages[0].tableMeta = {
      tbl: { columns: { 工程: ["note-link"] }, noteLinks: { 混ぜる: TRASHED } },
    } as never;
    writeFileSync(p("notes", "plan1.json"), JSON.stringify(plan));
    const out = JSON.stringify(await tools.get("export_prov")!({ noteId: "plan1", scope: "plan" }));
    expect(out).toContain("row-note-unavailable");
    expect(out).not.toContain("SECRETTITLE");
    expect(out).not.toContain("SECRETBODY");
  });

  it("ふつうのノートは今までどおり読める・探せる", async () => {
    expect(await call("get_note", { noteId: "alive" })).toContain("ふつうの本文");
    expect(await call("search_notes", { query: "ふつうの本文" })).toContain("alive");
  });

  it("ゴミ箱のスキルは課題の指示に混ぜない", () => {
    expect(JSON.stringify(loadSkillsFor(root, "ja", "procedure"))).not.toContain("SECRET");
  });
});
