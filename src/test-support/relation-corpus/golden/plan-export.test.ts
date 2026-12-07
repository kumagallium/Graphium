// 固定値: 2 計画の書き出し（plan-export.ts の buildPlanProvJsonLd）
//
// - app: note-app.tsx の handleExportPlanProv（app-inputs.ts の appPlanExport）。移行済みの文書
// - mcp: export_prov の scope "plan"（src/mcp/export-prov.ts）。保存されたままの文書
// 対象は計画ノート（索引の kind が plan）

import { afterAll, beforeAll, describe, it } from "vitest";
import { isPlanNote } from "../../../features/note-context/reserved-folders";
import { buildCorpus } from "../corpus";
import { appPlanExport } from "./app-inputs";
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

const planIds = corpus.noteIndex.notes.filter((n) => isPlanNote(n)).map((n) => n.noteId);

describe("固定値: 計画の PROV-JSON-LD", () => {
  it("計画ノートが見本にある", () => {
    if (planIds.length < 2) throw new Error("計画ノートが足りない");
  });
  it.each(planIds.map((id) => [id] as const))("%s", async (id) => {
    const app = capture(() => appPlanExport(corpus, id));
    const mcp = maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "plan" }));
    await expectGolden("plan-export", id, { app, mcp }, { [vault.root]: "<root>" });
  });
});

describe("固定値: 計画の PROV の引数の組み合わせ（MCP）", () => {
  it("includeChats: true / includeBody: false", async () => {
    const out: Record<string, unknown> = {};
    for (const id of planIds) {
      out[id] = {
        includeChats: maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "plan", includeChats: true })),
        noBody: maybeJson(await vault.callTool("export_prov", { noteId: id, scope: "plan", includeBody: false })),
      };
    }
    await expectGolden("plan-export", "_mcp-options", out, { [vault.root]: "<root>" });
  });
});

registerGoldenFileCheck(["plan-export"]);
