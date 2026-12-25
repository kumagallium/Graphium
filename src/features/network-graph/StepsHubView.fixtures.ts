// ステップの画面のストーリー用の見本データ（StepsHubView と左ナビの比較ストーリーで共有する）

import type { ProcessIndex, ProcessIndexEntry } from "./process-index";
import type { GraphiumIndex, NoteIndexEntry } from "../navigation/index-file";

const daysAgo = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();

type Spec = {
  id: string;
  title: string;
  steps: string[];
  days: number;
  materials: string[];
  tools: string[];
  params?: string[];
  outputs?: string[];
  /** 派生元のノート（続き・計画の行から作ったノート） */
  from?: string;
};

const SPECS: Spec[] = [
  {
    id: "n1", title: "Cu粉末の焼結実験（第1回）", days: 1,
    steps: ["秤量", "混合", "成形", "焼成", "研磨", "SEM観察"],
    materials: ["Cu粉末", "バインダー", "エタノール"],
    tools: ["遊星ボールミル", "一軸プレス", "管状炉"],
    params: ["焼成温度 800℃", "保持時間 2h"],
    outputs: ["焼結体", "SEM像"],
  },
  {
    id: "n2", title: "Bi2Te3 の熱電特性評価", days: 3,
    steps: ["合成", "XRD測定", "ゼーベック係数測定", "熱伝導率測定"],
    materials: ["Bi", "Te"],
    tools: ["XRD", "ZEM-3", "LFA"],
    params: ["測定温度 300–600 K"],
    outputs: ["XRDパターン", "ゼーベック係数"],
  },
  {
    id: "n3", title: "第2回焼結実験の計画", days: 6,
    steps: ["秤量", "混合", "成形", "焼成"],
    materials: ["Cu粉末", "バインダー"],
    tools: ["管状炉"],
    params: ["焼成温度 850℃"],
  },
  {
    id: "n4", title: "前駆体の予備検討", days: 20,
    steps: ["溶液調製", "乾燥"],
    materials: ["硝酸塩", "純水"],
    tools: [],
  },
];

/** プレビューが実物らしく見えるよう、工程の直列と素材・道具のつながりを作る */
function processEntry(s: Spec): ProcessIndexEntry {
  const steps = s.steps.map((name, i) => ({ id: `${s.id}-s${i}`, name, params: [] }));
  const entities: any[] = [];
  const edges: any[] = [];
  s.steps.forEach((name, i) => {
    if (i === s.steps.length - 1) return;
    const outId = `${s.id}-out${i}`;
    entities.push({ id: outId, label: `${name}の生成物`, kind: "output", attrs: [] });
    edges.push({ id: `${outId}-g`, kind: "generates", source: `${s.id}-s${i}`, target: outId });
    edges.push({ id: `${outId}-u`, kind: "used", source: outId, target: `${s.id}-s${i + 1}` });
  });
  s.materials.forEach((label, i) => {
    const id = `${s.id}-mat${i}`;
    entities.push({ id, label, kind: "material", attrs: [] });
    edges.push({ id: `${id}-u`, kind: "used", source: id, target: `${s.id}-s0` });
  });
  s.tools.forEach((label, i) => {
    const id = `${s.id}-tool${i}`;
    entities.push({ id, label, kind: "tool", attrs: [] });
    edges.push({ id: `${id}-u`, kind: "used", source: id, target: steps[Math.min(i + 1, steps.length - 1)].id });
  });
  return {
    noteId: s.id,
    title: s.title,
    sourceModifiedAt: daysAgo(s.days),
    projectedAt: daysAgo(s.days),
    graph: { steps, entities, edges } as ProcessIndexEntry["graph"],
    summary: {
      stepCount: steps.length,
      materialCount: s.materials.length,
      toolCount: s.tools.length,
      outputCount: entities.filter((e) => e.kind === "output").length,
      branching: false,
    },
  };
}

function noteEntry(s: Spec): NoteIndexEntry {
  const inline = (label: "material" | "tool" | "attribute" | "output", texts: string[]) =>
    texts.map((text, i) => ({ blockId: `${s.id}-${label}-${i}`, label, text, entityId: `${s.id}-${label}-e${i}` }));
  return {
    noteId: s.id,
    title: s.title,
    modifiedAt: daysAgo(s.days),
    createdAt: daysAgo(s.days + 2),
    headings: [],
    labels: [],
    outgoingLinks: [],
    derivedFromNoteId: s.from,
    steps: s.steps.map((text, i) => ({ blockId: `${s.id}-s${i}`, text })),
    inlineLabels: [
      ...inline("material", s.materials),
      ...inline("tool", s.tools),
      ...inline("attribute", s.params ?? []),
      ...inline("output", s.outputs ?? []),
    ],
  } as NoteIndexEntry;
}

export const PROCESS_INDEX: ProcessIndex = { version: 1, updatedAt: daysAgo(0), processes: SPECS.map(processEntry) };
export const NOTE_INDEX: GraphiumIndex = { version: 1, updatedAt: daysAgo(0), notes: SPECS.map(noteEntry) };


// 流れが複数のノートにまたがる見本: 計画 → 工程 → 続き、続きの枝分かれ、つながりの無いノート
const flow = (id: string, title: string, steps: string[], days: number, from?: string): Spec => ({
  id, title, steps, days, from, materials: [], tools: [],
});
const LINEAGE_SPECS: Spec[] = [
  flow("p1", "工程 1", ["合成"], 1, "plan"),
  flow("p1a", "↳ 合成", ["熱処理", "評価"], 0, "p1"),
  flow("p1b", "↳ 測定", ["測定"], 1, "p1"),
  flow("l1", "LiCoO2 の合成", ["混合"], 3),
  flow("l1a", "↳ 粉砕", ["粉砕", "成形"], 2.5, "l1"),
  flow("l1b", "↳ 焼成", ["焼成"], 2, "l1"),
  flow("l1c", "↳ XRD", ["XRD"], 1.5, "l1b"),
  ...SPECS.slice(1, 3),
];
export const LINEAGE_PROCESS_INDEX: ProcessIndex = {
  version: 1,
  updatedAt: daysAgo(0),
  processes: LINEAGE_SPECS.map(processEntry),
};
export const LINEAGE_NOTE_INDEX: GraphiumIndex = {
  version: 1,
  updatedAt: daysAgo(0),
  notes: [
    { ...noteEntry(flow("plan", "電池材料の計画", [], 1)), kind: "plan" } as NoteIndexEntry,
    ...LINEAGE_SPECS.map((s) => ({
      ...noteEntry(s),
      // 続きは、元のノートの最後のステップから出る
      outgoingLinks: LINEAGE_SPECS.filter((c) => c.from === s.id).map((c) => ({
        targetNoteId: c.id, targetBlockId: `${s.id}-s${s.steps.length - 1}`, layer: "prov" as const, via: "noteLink" as const,
      })),
    })),
  ],
};
