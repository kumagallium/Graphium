// 固定値: 9 来歴パネル・工程グラフ
//   network-graph/lineage-builder.ts（buildLineageTree）・lineage-stack-builder.ts（buildLineageStack）・
//   lineage-flow-builder.ts（buildLevelFlow・withPlanSteps・buildProcedureFlow）・plan-flow.ts
//
// 本番の呼び出し元（アプリだけ。MCP は組まない）:
//   - tree: use-file-manager.ts:869（近傍グラフと同じ files・docs・素材の索引）
//   - stack: lineage-panel-base.ts:63（labels は t() の文言。手順の索引は getLatestProcessIndex）
//   - 段ごとの図: lineage-flow-panel.tsx:58（buildLevelFlow）・:80 付近（withPlanSteps）
//   - 工程グラフ: note-app.tsx:5471 / :7345 / plan-flow-editor.tsx:227（buildPlanFlowGraph）
// 文書はストレージが移行を通したもの。

import { describe, it } from "vitest";
import { buildLevelFlow, planHasOperation, withPlanSteps, type LevelFlow } from "../../../features/network-graph/lineage-flow-builder";
import { buildLineageStack } from "../../../features/network-graph/lineage-stack-builder";
import { buildLineageTree } from "../../../features/network-graph/lineage-builder";
import {
  buildPlanFlowGraph,
  collectCrossNoteReferencesTo,
  collectOperationNoteIds,
  collectOperationRows,
  findPlanNotesOf,
} from "../../../features/network-graph/plan-flow";
import { t } from "../../../i18n";
import type { GraphiumDocument } from "../../../lib/document-types";
import { buildCorpus, fileOf } from "../corpus";
import { appProcessIndex } from "./app-inputs";
import { capture, expectGolden, useFixedClock, registerGoldenFileCheck } from "./golden-helpers";

useFixedClock();
const corpus = buildCorpus();
const trashed = new Set(corpus.noteIndex.notes.filter((n) => n.deletedAt).map((n) => n.noteId));
const visible = corpus.migrated.filter((c) => !trashed.has(c.id));
const files = visible.map((c) => fileOf(c.id, c.doc));
const docs = new Map<string, GraphiumDocument>(visible.map((c) => [c.id, c.doc]));
const processIndex = appProcessIndex(corpus);
const index = corpus.noteIndex;

// lineage-panel-base.ts:70 の文言
const stackLabels = () => ({
  wholeNote: t("lineageStack.wholeNote"),
  sources: t("lineageStack.sources"),
  groupMaterials: t("lineageStack.group.materials"),
  groupNotes: t("lineageStack.group.notes"),
  groupKnowledge: t("lineageStack.group.knowledge"),
  groupClaims: t("lineageStack.group.claims"),
  groupTopics: t("lineageStack.group.topics"),
});

function panel(id: string) {
  const tree = buildLineageTree(id, files, docs, corpus.mediaIndex);
  const stack = tree
    ? buildLineageStack({ currentId: tree.id, tree, files, docs, mediaIndex: corpus.mediaIndex, processIndex, labels: stackLabels() })
    : null;
  // lineage-flow-panel.tsx:45 の文言
  const labels = {
    derivedBand: t("lineageFlow.derivedBand"),
    wholeNote: t("lineageStack.wholeNote"),
    bandMore: (label: string, count: number) => t("lineageFlow.bandMore", { label, count: String(count) }),
  };
  const procLabels = { derivedBand: labels.derivedBand, noSteps: t("lineageFlow.noSteps"), here: t("lineageStack.here") };
  const levelFlows: Record<string, LevelFlow> = {};
  if (stack) {
    const currentId = Object.values(stack.nodes).find((n) => n.isCurrent)?.id ?? null;
    for (const nodeId of Object.keys(stack.nodes)) {
      const base = buildLevelFlow({ nodeId, stack, docs, index, processIndex, labels });
      levelFlows[nodeId] = base;
      if (base.kind === "plan") {
        levelFlows[`${nodeId} (手順を表示)`] = withPlanSteps(
          base,
          { docs, index, processIndex, stack, focusOperationId: null, currentId, labels: procLabels },
          nodeId,
        );
      }
    }
  }
  return { tree, stack, levelFlows };
}

describe("固定値: 来歴パネル（系譜）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    await expectGolden("lineage-panel", id, capture(() => panel(id)));
  });
});

describe("固定値: 工程グラフ（plan-flow.ts）", () => {
  it.each(corpus.migrated.map((c) => [c.id] as const))("%s", async (id) => {
    const doc = corpus.migrated.find((x) => x.id === id)!.doc;
    const result = capture(() => {
      const rows = collectOperationRows(doc, index);
      return {
        rows,
        flow: buildPlanFlowGraph({ rows, index, processIndex }),
        operationNoteIds: collectOperationNoteIds(index, id),
        planNotesOfThis: findPlanNotesOf(index, id).map((n) => n.noteId),
        crossNoteReferencesToThis: collectCrossNoteReferencesTo(processIndex, id).map((r) => ({
          fromNoteId: r.fromNoteId,
          linkId: r.link.id,
        })),
      };
    });
    await expectGolden("plan-flow", id, result);
  });
});

// planHasOperation は段の図に対する問い合わせなので、計画の段で 1 回だけ固定する
describe("固定値: planHasOperation", () => {
  it("計画ノートの段に、行のノートが含まれるか", async () => {
    const tree = buildLineageTree("plan-bread", files, docs, corpus.mediaIndex)!;
    const stack = buildLineageStack({ currentId: tree.id, tree, files, docs, mediaIndex: corpus.mediaIndex, processIndex, labels: stackLabels() })!;
    const labels = { derivedBand: "", wholeNote: "", bandMore: (l: string) => l };
    const base = buildLevelFlow({ nodeId: "plan-bread", stack, docs, index, processIndex, labels });
    await expectGolden("plan-flow", "_planHasOperation", {
      kind: base.kind,
      stepKnead: planHasOperation(base, "step-knead"),
      stepBake: planHasOperation(base, "step-bake"),
      noteA: planHasOperation(base, "note-a"),
    });
  });
});

registerGoldenFileCheck(["lineage-panel","plan-flow"]);
