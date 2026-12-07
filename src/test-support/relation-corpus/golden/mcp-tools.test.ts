// 固定値: 12 MCP（mcp/graph-views.ts の export と、mcp/tools.ts の get_note・find_notes_using・trace_lineage の関係の部分）
//
// 一時フォルダに見本の束を書き出し（保存されたままのノート本体・アプリが作った索引・素材の索引・メモ）、
// インメモリの MCP クライアントから道具を呼ぶ。本番のデータフォルダは触らない。
// get_note は返り値のうち、本文（"## 本文" 以降）を除いた部分（上流・派生・つながり・ナレッジ層・メモなど）を固定する。

import { afterAll, beforeAll, describe, it } from "vitest";
import { buildFlowPayload, buildKnowledgeAppPayload, buildLineagePayload, readClaimTopicMetas } from "../../../mcp/graph-views";
import { traceLineage } from "../../../mcp/lineage";
import { buildCorpus } from "../corpus";
import { capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";
import { openVault, type Vault } from "./vault";

useFixedClock();
const corpus = buildCorpus();
let vault: Vault;
beforeAll(async () => {
  vault = await openVault(corpus);
});
afterAll(async () => {
  await vault.close();
});

const replace = () => ({ [vault.root]: "<root>" });

/** get_note の返り値から、本文の部分を外す */
function relationPart(text: unknown): unknown {
  if (typeof text !== "string") return text;
  const at = text.indexOf("\n## 本文\n");
  return at >= 0 ? text.slice(0, at) : text;
}

describe("固定値: MCP の道具と図", () => {
  it.each(corpus.raw.map((c) => [c.id] as const))("%s", async (id) => {
    const raw = corpus.raw.find((x) => x.id === id)!;
    const trace = capture(() => traceLineage(id, { direction: "both", depth: 2 }, vault.root));
    await expectGolden(
      "mcp-tools",
      id,
      {
        get_note: relationPart(await vault.callTool("get_note", { noteId: id })),
        trace_lineage: await vault.callTool("trace_lineage", { noteId: id }),
        trace_lineage_downstream_depth3: await vault.callTool("trace_lineage", { noteId: id, direction: "downstream", depth: 3 }),
        // 図（会話の中のグラフ）に渡すデータ
        flowPayload: capture(() => buildFlowPayload(JSON.parse(JSON.stringify(raw.doc)))),
        lineagePayload: "threw" in (trace as object) ? trace : capture(() => buildLineagePayload(trace as never, raw.doc.title, vault.root)),
      },
      replace(),
    );
  });

  it("資料の ID（pdf: / url: / document: / conversation: / memo:）から辿る", async () => {
    const ids = [
      "pdf:file-pdf-1",
      "url:https://example.com/article",
      "document:file-doc-1",
      "conversation:conv-claude-code-sess1",
      "memo:memo-1",
      "chat:chat-1",
      "shared:shared-9",
      "data:file-csv-1",
      "image:file-img-2",
      "no-such-note",
    ];
    const out: Record<string, unknown> = {};
    for (const id of ids) out[id] = await vault.callTool("trace_lineage", { noteId: id, direction: "both", depth: 2 });
    await expectGolden("mcp-tools", "_trace-external", out, replace());
  });

  it("find_notes_using（物の印の横断）", async () => {
    const queries: Record<string, unknown>[] = [
      { text: "生地" },
      { text: "強力粉", label: "material" },
      { text: "オーブン", label: "tool" },
      { text: "ボウル" },
      { entityId: "ent_dough" },
      { entityId: "ent_dough_photo" },
      { text: "生地", partial: false },
      { text: "なし" },
    ];
    const out = [];
    for (const q of queries) out.push({ query: q, result: await vault.callTool("find_notes_using", q) });
    await expectGolden("mcp-tools", "_find-notes-using", out, replace());
  });

  it("グラフの図: 知見 → トピックの線の元（readClaimTopicMetas）と全体グラフ", async () => {
    const metas = readClaimTopicMetas(corpus.noteIndex, vault.root);
    await expectGolden(
      "mcp-tools",
      "_graph-views",
      {
        claimTopicMetas: metas,
        knowledgeApp: buildKnowledgeAppPayload({}, vault.root),
        knowledgeAppScopedToPlanFolder: buildKnowledgeAppPayload({ folder: "計画" }, vault.root),
      },
      replace(),
    );
  });
});

registerGoldenFileCheck(["mcp-tools"]);
