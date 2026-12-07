// 固定値: 1 ノートの PROV-JSON-LD（アプリの書き出しと、MCP の export_prov）
//
// - app: note-app.tsx の handleExportProvJsonLd の組み立て（app-inputs.ts の appNoteExport）。
//   文書はストレージが読み込み時に移行（migrateToLatest）を通したもの
// - mcp: MCP の export_prov（src/mcp/read-tools.ts → export-prov.ts の buildProvJsonLdText）。
//   一時フォルダに置いた保存されたままのノートを、移行を通さずに読む。scope は "note" を指定

import { afterAll, beforeAll, describe, it } from "vitest";
import type { WikiEntityInfo } from "../../../features/prov-export/export-jsonld";
import { buildCorpus } from "../corpus";
import { appNoteExport } from "./app-inputs";
import { capture, expectGolden, registerGoldenFileCheck, useFixedClock } from "./golden-helpers";
import { maybeJson, openVault, type Vault } from "./vault";

useFixedClock();
const corpus = buildCorpus();
let vault: Vault;
beforeAll(async () => {
  vault = await openVault(corpus);
});
afterAll(async () => {
  await vault.close();
});

describe("固定値: ノート 1 件の PROV-JSON-LD", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const c = corpus.migrated.find((x) => x.id === id)!;
    const app = capture(() => appNoteExport(corpus, { ...c, doc: JSON.parse(JSON.stringify(c.doc)) }));
    const mcp = maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "note" }));
    await expectGolden("note-export", id, { app, mcp }, { [vault.root]: "<root>" });
  });
});

// 本番で使われる引数の組み合わせ（アプリは includeChats: false 固定。MCP は道具の引数で includeChats・includeBody を指定できる）
describe("固定値: MCP の export_prov の引数の組み合わせ", () => {
  it("includeChats: true / includeBody: false / 両方", async () => {
    const ids = ["chat-note", "mentions-hub", "step-table-source", "edit-history-note", "memo-quote-note"];
    const out: Record<string, unknown> = {};
    for (const id of ids) {
      out[id] = {
        includeChats: maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "note", includeChats: true })),
        noBody: maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "note", includeBody: false })),
        chatsAndNoBody: maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "note", includeChats: true, includeBody: false })),
      };
    }
    await expectGolden("note-export", "_mcp-options", out, { [vault.root]: "<root>" });
  });
});

describe("固定値: ナレッジの ID と同じ相手を wikiEntities で見分ける", () => {
  it("ふつうのノートと同じ ID の知見がある（note-extras の wikiEntityIds）", async () => {
    // 同じ ID のナレッジが wikiEntities にあれば、ふつうのノートへの線（references）でなく影響として出る
    const collide: WikiEntityInfo[] = ["note-a", "note-b"].map((id) => ({
      id,
      title: `${id}と同じ ID の知見`,
      kind: "claim",
      status: "active",
      generatedAt: "2026-03-03T09:00:00.000Z",
      model: "assistant-model",
      derivedFromNotes: [],
    }));
    const c = corpus.migrated.find((x) => x.id === "mentions-hub")!;
    await expectGolden("note-export", "_wiki-id-collision", capture(() => appNoteExport(corpus, { ...c, doc: JSON.parse(JSON.stringify(c.doc)) }, collide)));
  });
});

registerGoldenFileCheck(["note-export"]);
