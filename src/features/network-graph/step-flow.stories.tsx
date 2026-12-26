// 手順フロービュー（React Flow 版ノードエディタ、F 案）のストーリー
//
// Entity（材料・道具・出力）が独立ノードになり、ノードは名前だけを見せる。
// 属性とパラメータはグラフ下（全画面では右横）のテーブルパネルで編集する
// ＝ ノート側の表そのもの。Playground は実 API（graph + テーブル + コール
// バック）をモック state で駆動する使用例を兼ねる。

import type { Meta, StoryObj } from "@storybook/react-vite";
import { useRef, useState } from "react";
import { StepFlowView } from "./step-flow-view";
import type { FlowSelection } from "./flow-attribute-table";
import type { TableData } from "./table-row-edit";
import type { FlowGraphData, FlowNoteRef, FlowStep } from "./activity-graph-adapter";
import { LocaleProvider } from "../../i18n";
import { useEdgeMemos } from "./use-edge-memos";
import { useStepMemos } from "./use-step-memos";
import type { CaptureEntry, CaptureIndex, MemoSourceEdge } from "../mobile-capture";

const meta: Meta = {
  title: "Organisms/StepFlow",
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <LocaleProvider>
        <div style={{ height: "100vh", padding: 16, boxSizing: "border-box", background: "#f5f8f5" }}>
          <Story />
        </div>
      </LocaleProvider>
    ),
  ],
};
export default meta;

type Story = StoryObj;

// ── モックデータ（材料を 2 バッチに分けて別々の手順へ + 順序のみ依存）──

const RICH_GRAPH: FlowGraphData = {
  steps: [
    { id: "s-mix", name: "混合・分割", params: [{ label: "比率: 7:3", entityId: "ent_attribute_ratio" }] },
    { id: "s-fire", name: "焼成", params: [{ label: "温度: 900C", entityId: "ent_attribute_temp" }, { label: "時間: 2h" }] },
    { id: "s-keep", name: "対照として保存", params: [] },
    { id: "s-dry", name: "乾燥", params: [] },
    { id: "s-weigh", name: "計量", params: [] },
  ],
  entities: [
    {
      id: "inline_material_ent_cu",
      label: "Cu粉末",
      kind: "material",
      entityId: "ent_cu",
      attrs: [
        { label: "純度: 99.9%", entityId: "ent_attr_purity" },
        { label: "質量: 7g", entityId: "ent_attr_mass" },
      ],
    },
    { id: "inline_material_ent_zn", label: "Zn粉末", kind: "material", entityId: "ent_zn", attrs: [] },
    { id: "inline_tool_ent_mortar", label: "乳鉢", kind: "tool", entityId: "ent_mortar", attrs: [] },
    {
      id: "inline_output_ent_a",
      label: "バッチA",
      kind: "output",
      entityId: "ent_a",
      attrs: [{ label: "質量: 5g", entityId: "ent_attr_ma" }],
    },
    {
      id: "inline_output_ent_b",
      label: "バッチB",
      kind: "output",
      entityId: "ent_b",
      attrs: [{ label: "用途: 対照" }], // entityId 無し = 表示のみ
    },
    {
      // 構造化テーブルの行由来: セル編集はノート側テーブルに書き戻る（tableRef）
      id: "entity_material-s-mix_試料C",
      label: "試料C",
      kind: "material",
      tableRef: { blockId: "material-s-mix", rowName: "試料C" },
      attrs: [
        { label: "純度: 99%" },
        { label: "質量: 2g" },
      ],
    },
  ],
  edges: [
    { id: "u1", kind: "used", source: "inline_material_ent_cu", target: "s-mix" },
    { id: "u2", kind: "used", source: "inline_material_ent_zn", target: "s-mix" },
    { id: "u3", kind: "used", source: "inline_tool_ent_mortar", target: "s-mix" },
    { id: "g1", kind: "generates", source: "s-mix", target: "inline_output_ent_a" },
    { id: "g2", kind: "generates", source: "s-mix", target: "inline_output_ent_b" },
    { id: "u6", kind: "used", source: "entity_material-s-mix_試料C", target: "s-mix" },
    { id: "u4", kind: "used", source: "inline_output_ent_a", target: "s-fire" },
    { id: "u5", kind: "used", source: "inline_output_ent_b", target: "s-keep" },
    { id: "ord1", kind: "orderOnly", source: "s-dry", target: "s-weigh", deletable: true },
  ],
};

// ── 表示のみ（デザイン確認用） ──

export const BranchingGraph: Story = {
  name: "分岐グラフ（表示）",
  render: () => <StepFlowView graph={RICH_GRAPH} />,
};

// ── 複数試料（同じ操作を条件違いで 3 回）──
//
// 手順の見出しは操作名だけを持つので、条件違いの並列ランは同じ名前のノードが
// 並ぶ。見分けは「兄弟の間で値が割れているパラメータ」がカードに小さく付く
// （全員同じ rpm: 300 は区別に効かないので出ない）。分岐は測定で合流する。

const PARALLEL_RUNS_GRAPH: FlowGraphData = {
  steps: [
    { id: "s-crush", name: "粉砕", params: [] },
    {
      id: "s-mill-0h",
      name: "ボールミリング",
      params: [{ label: "rpm: 300" }, { label: "time: 0 h" }],
    },
    {
      id: "s-mill-1h",
      name: "ボールミリング",
      params: [{ label: "rpm: 300" }, { label: "time: 1 h" }],
    },
    {
      id: "s-mill-3h",
      name: "ボールミリング",
      params: [{ label: "rpm: 300" }, { label: "time: 3 h" }],
    },
    { id: "s-measure", name: "測定", params: [] },
  ],
  entities: [
    { id: "e-powder", label: "粉末", kind: "output", entityId: "ent_powder", attrs: [] },
    { id: "e-0h", label: "0h ボールミルド粉末", kind: "output", entityId: "ent_0h", attrs: [] },
    { id: "e-1h", label: "1h ボールミルド粉末", kind: "output", entityId: "ent_1h", attrs: [] },
    { id: "e-3h", label: "3h ボールミルド粉末", kind: "output", entityId: "ent_3h", attrs: [] },
    { id: "e-data", label: "熱電特性データ", kind: "output", entityId: "ent_data", attrs: [] },
  ],
  edges: [
    { id: "g0", kind: "generates", source: "s-crush", target: "e-powder" },
    { id: "u0", kind: "used", source: "e-powder", target: "s-mill-0h" },
    { id: "u1", kind: "used", source: "e-powder", target: "s-mill-1h" },
    { id: "u3", kind: "used", source: "e-powder", target: "s-mill-3h" },
    { id: "g1", kind: "generates", source: "s-mill-0h", target: "e-0h" },
    { id: "g2", kind: "generates", source: "s-mill-1h", target: "e-1h" },
    { id: "g3", kind: "generates", source: "s-mill-3h", target: "e-3h" },
    { id: "m0", kind: "used", source: "e-0h", target: "s-measure" },
    { id: "m1", kind: "used", source: "e-1h", target: "s-measure" },
    { id: "m3", kind: "used", source: "e-3h", target: "s-measure" },
    { id: "gd", kind: "generates", source: "s-measure", target: "e-data" },
  ],
};

export const ParallelRuns: Story = {
  name: "複数試料の分岐・合流（同名ステップ）",
  render: () => <StepFlowView graph={PARALLEL_RUNS_GRAPH} />,
};

// ── derived エッジ（#754: derived_from / reproduction_of リンク由来）──
//
// block-link で書いた derived_from / reproduction_of が prov:wasDerivedFrom として
// フローに出るケース。派生元 → 派生した側の向きに実線を張る。generator.ts の
// wasDerivedFrom は 3 由来（derived_from / reproduction_of / used・generated の
// フォールバック）を区別なく生成するが、FlowEdge.linkType で LINK_TYPE_META と
// 同じ色に出し分ける（derived_from=紫 / reproduction_of=橙）。派生元がラベル無し
// 段落から合成された Entity（block kind）のケースも合わせて確認する。

const DERIVED_GRAPH: FlowGraphData = {
  steps: [{ id: "s-synthesize", name: "合成", params: [] }],
  entities: [
    { id: "inline_output_ent_sample", label: "試料A", kind: "output", entityId: "ent_sample", attrs: [] },
    {
      // derived_from で参照した先行研究の結果（ラベル無し段落から合成された block kind）
      id: "block_prior_result",
      label: "先行研究の結果",
      kind: "block",
      attrs: [],
    },
    {
      // reproduction_of で再現対象にした過去の実験（別の block kind）
      id: "block_repro_target",
      label: "再現対象の実験",
      kind: "block",
      attrs: [],
    },
  ],
  edges: [
    { id: "g-sample", kind: "generates", source: "s-synthesize", target: "inline_output_ent_sample" },
    // linkType 無し = derived_from（紫）
    {
      id: "derived-1",
      kind: "derived",
      source: "block_prior_result",
      target: "inline_output_ent_sample",
    },
    // linkType = reproduction_of（橙）
    {
      id: "derived-2",
      kind: "derived",
      source: "block_repro_target",
      target: "inline_output_ent_sample",
      linkType: "reproduction_of",
    },
  ],
};

export const DerivedEdge: Story = {
  name: "derived エッジ（wasDerivedFrom）",
  render: () => <StepFlowView graph={DERIVED_GRAPH} />,
};

export const EmptyState: Story = {
  name: "空状態（手順ゼロの入口）",
  render: () => (
    <StepFlowView graph={{ steps: [], entities: [], edges: [] }} onAddActivity={() => console.log("add")} />
  ),
};

// ── フル操作デモ（実 API の使用例をモック state で） ──

/** ノート側の表のモック。パネルの編集はここに書き戻る（実アプリでは BlockNote の table ブロック） */
const INITIAL_TABLES: Record<string, TableData> = {
  "material-s-mix": {
    blockId: "material-s-mix",
    headers: ["名前", "純度", "質量"],
    rows: [["試料C", "99%", "2g"]],
  },
};

function Playground({
  initialGraph = RICH_GRAPH,
  initialTables = INITIAL_TABLES,
}: {
  initialGraph?: FlowGraphData;
  initialTables?: Record<string, TableData>;
} = {}) {
  const [graph, setGraph] = useState<FlowGraphData>(initialGraph);
  const [tables, setTables] = useState<Record<string, TableData>>(initialTables);
  const counter = useRef(0);

  const patchTable = (blockId: string, fn: (t: TableData) => TableData) =>
    setTables((all) => (all[blockId] ? { ...all, [blockId]: fn(all[blockId]) } : all));

  /** Entity が属する step（出力なら generates の元、入力なら used の先） */
  const owningStepOf = (entityNodeId: string): string | null => {
    const gen = graph.edges.find((e) => e.kind === "generates" && e.target === entityNodeId);
    if (gen) return gen.source;
    return graph.edges.find((e) => e.kind === "used" && e.source === entityNodeId)?.target ?? null;
  };

  const wouldCycle = (producer: string, consumer: string): boolean => {
    const adj = new Map<string, string[]>();
    for (const e of graph.edges) {
      if (e.kind !== "orderOnly") continue;
      adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    }
    const stack = [consumer];
    const visited = new Set<string>();
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === producer) return true;
      if (visited.has(cur)) continue;
      visited.add(cur);
      stack.push(...(adj.get(cur) ?? []));
    }
    return false;
  };

  return (
    <StepFlowView
      graph={graph}
      onConnectSteps={(producer, consumer) => {
        if (wouldCycle(producer, consumer)) return { error: "cycle_detected" };
        setGraph((g) => ({
          ...g,
          edges: [
            ...g.edges,
            { id: `ord-${counter.current++}`, kind: "orderOnly", source: producer, target: consumer, deletable: true },
          ],
        }));
        return { error: null };
      }}
      onRemoveOrderEdge={(producer, consumer) =>
        setGraph((g) => ({
          ...g,
          edges: g.edges.filter(
            (e) => !(e.kind === "orderOnly" && e.source === producer && e.target === consumer),
          ),
        }))
      }
      onConnectEntityToStep={(entityNodeId, stepBlockId) =>
        setGraph((g) => ({
          ...g,
          edges: [
            ...g.edges,
            { id: `used-${counter.current++}`, kind: "used", source: entityNodeId, target: stepBlockId },
          ],
        }))
      }
      onAddActivity={() => {
        const id = `new-step-${counter.current++}`;
        setGraph((g) => ({
          ...g,
          steps: [...g.steps, { id, name: `ステップ ${g.steps.length + 1}`, params: [] }],
        }));
      }}
      onRenameActivity={(blockId, title) =>
        setGraph((g) => ({
          ...g,
          steps: g.steps.map((s) => (s.id === blockId ? { ...s, name: title } : s)),
        }))
      }
      onDeleteActivity={(blockId) =>
        setGraph((g) => ({
          ...g,
          steps: g.steps.filter((s) => s.id !== blockId),
          edges: g.edges.filter((e) => e.source !== blockId && e.target !== blockId),
        }))
      }
      onJumpToBlock={(blockId) => console.log("jump to", blockId)}
      getStepContentCount={(blockId) => (blockId === "s-mix" ? 2 : 0)}
      onCreateSectionTable={(
        stepId: string,
        kind: "attribute" | "material" | "tool" | "output",
        name: string,
      ) => {
        // 空の 1 マスに打ち込まれた内容で表を作る。パラメータは name がキー、
        // 入出力・ツールは name が 1 行目の名前になる
        const blockId = kind === "attribute" ? `param-${stepId}` : `${kind}-${stepId}`;
        setTables((all) =>
          all[blockId]
            ? all
            : {
                ...all,
                [blockId]:
                  kind === "attribute"
                    ? { blockId, headers: [name], rows: [[""]] }
                    : { blockId, headers: ["名前"], rows: [[name]] },
              },
        );
        if (kind === "attribute") return;
        const id = `entity_${blockId}_${name}`;
        setGraph((g) => ({
          ...g,
          entities: [...g.entities, { id, label: name, kind, tableRef: { blockId, rowName: name }, attrs: [] }],
          edges: [
            ...g.edges,
            kind === "output"
              ? { id: `g-${counter.current++}`, kind: "generates", source: stepId, target: id }
              : { id: `u-${counter.current++}`, kind: "used", source: id, target: stepId },
          ],
        }));
      }}
      onRenameEntity={(entityId, text) =>
        setGraph((g) => ({
          ...g,
          steps: g.steps.map((s) => ({
            ...s,
            params: s.params.map((p) => (p.entityId === entityId ? { ...p, label: text } : p)),
          })),
          entities: g.entities.map((e) => ({
            ...e,
            label: e.entityId === entityId ? text : e.label,
            attrs: e.attrs.map((a) => (a.entityId === entityId ? { ...a, label: text } : a)),
          })),
        }))
      }
      onRemoveEntity={(entityId) =>
        setGraph((g) => {
          const target = g.entities.find((e) => e.entityId === entityId);
          return {
            ...g,
            steps: g.steps.map((s) => ({
              ...s,
              params: s.params.filter((p) => p.entityId !== entityId),
            })),
            entities: g.entities
              .filter((e) => e.entityId !== entityId)
              .map((e) => ({ ...e, attrs: e.attrs.filter((a) => a.entityId !== entityId) })),
            edges: target ? g.edges.filter((e) => e.source !== target.id && e.target !== target.id) : g.edges,
          };
        })
      }
      onMergeEntities={(producer, consumers) => {
        // 実アプリでは informed_by を張り、generator が同名の入力を出力へまとめる。
        // ここではその結果（入力ノードが消え、出力から使う手順へ線が付く）を直接作る
        setGraph((g) => {
          const outputs = g.edges.filter((e) => e.kind === "generates" && e.source === producer).map((e) => e.target);
          const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
          const dropped = new Set<string>();
          const added: typeof g.edges = [];
          for (const used of g.edges.filter((e) => e.kind === "used" && consumers.includes(e.target))) {
            const input = g.entities.find((e) => e.id === used.source);
            const output = g.entities.find((e) => outputs.includes(e.id) && input && key(e.label) === key(input.label));
            if (!input || !output || input.kind === "output") continue;
            dropped.add(input.id);
            added.push({ id: `used-${counter.current++}`, kind: "used", source: output.id, target: used.target });
          }
          return {
            ...g,
            entities: g.entities.filter((e) => !dropped.has(e.id)),
            edges: [...g.edges.filter((e) => !dropped.has(e.source) && !dropped.has(e.target)), ...added],
          };
        });
        return { error: null };
      }}
      onCreateStepFromEntity={(entityNodeId) => {
        const id = `new-step-${counter.current++}`;
        setGraph((g) => {
          const entity = g.entities.find((e) => e.id === entityNodeId);
          if (!entity) return g;
          return {
            ...g,
            steps: [...g.steps, { id, name: `ステップ ${g.steps.length + 1}`, params: [] }],
            edges: [...g.edges, { id: `u-${counter.current++}`, kind: "used", source: entityNodeId, target: id }],
          };
        });
      }}
      onRenameTableRow={(blockId, rowName, newName) => {
        patchTable(blockId, (t) => ({
          ...t,
          rows: t.rows.map((r) => (r[0] === rowName ? [newName, ...r.slice(1)] : r)),
        }));
        setGraph((g) => ({
          ...g,
          entities: g.entities.map((e) =>
            e.tableRef?.blockId === blockId && e.tableRef.rowName === rowName
              ? { ...e, label: newName, tableRef: { blockId, rowName: newName } }
              : e,
          ),
        }));
      }}
      onRemoveTableRow={(blockId, rowName) => {
        patchTable(blockId, (t) => ({ ...t, rows: t.rows.filter((r) => r[0] !== rowName) }));
        setGraph((g) => {
          const target = g.entities.find(
            (e) => e.tableRef?.blockId === blockId && e.tableRef.rowName === rowName,
          );
          return {
            ...g,
            entities: g.entities.filter((e) => e !== target),
            edges: target ? g.edges.filter((e) => e.source !== target.id && e.target !== target.id) : g.edges,
          };
        });
      }}
      // ── パネル（選択の裏にある step の中身ぜんぶ） ──
      getPanelFor={(selection: FlowSelection) => {
        if (!selection) return null;
        const stepId =
          selection.kind === "step" ? selection.step.id : owningStepOf(selection.entity.id);
        const step = graph.steps.find((st) => st.id === stepId);
        if (!stepId || !step) return null;
        const ref = selection.kind === "entity" ? selection.entity.tableRef : undefined;
        return {
          stepId,
          stepName: step.name,
          tables: {
            attribute: tables[`param-${stepId}`] ?? null,
            material: tables[`material-${stepId}`] ?? null,
            tool: tables[`tool-${stepId}`] ?? null,
            output: tables[`output-${stepId}`] ?? null,
          },
          highlight: ref ? { blockId: ref.blockId, rowName: ref.rowName } : undefined,
          proseHighlight:
            selection.kind === "entity" && !ref ? (selection.entity.entityId ?? undefined) : undefined,
          prose: [
            ...step.params
              .filter((pp) => !!pp.entityId)
              .map((pp) => ({ entityId: pp.entityId!, kind: "attribute" as const, label: pp.label })),
            ...graph.entities
              .filter(
                (e): e is typeof e & { kind: Exclude<typeof e.kind, "block"> } =>
                  e.kind !== "block" && !e.tableRef && !!e.entityId && owningStepOf(e.id) === stepId,
              )
              .map((e) => ({ entityId: e.entityId!, nodeId: e.id, kind: e.kind, label: e.label, attrs: e.attrs })),
          ],
        };
      }}
      onSetCell={(blockId, rowIndex, colIndex, value) =>
        patchTable(blockId, (t) => ({
          ...t,
          rows: t.rows.map((r, i) =>
            i === rowIndex ? r.map((c, j) => (j === colIndex ? value : c)) : r,
          ),
        }))
      }
      onRenameColumn={(blockId, colIndex, name) =>
        patchTable(blockId, (t) => ({
          ...t,
          headers: t.headers.map((h, i) => (i === colIndex ? name : h)),
        }))
      }
      onAddColumn={(blockId, name) =>
        patchTable(blockId, (t) => ({
          ...t,
          headers: [...t.headers, name],
          rows: t.rows.map((r) => [...r, ""]),
        }))
      }
      onRemoveColumn={(blockId, colIndex) =>
        patchTable(blockId, (t) => ({
          ...t,
          headers: t.headers.filter((_, i) => i !== colIndex),
          rows: t.rows.map((r) => r.filter((_, i) => i !== colIndex)),
        }))
      }
      onAddRow={(blockId, name) => {
        patchTable(blockId, (t) => ({
          ...t,
          rows: [...t.rows, [name, ...t.headers.slice(1).map(() => "")]],
        }));
        // 表の 1 行 = 1 Entity なので、行を足すとノードも増える
        // （blockId は `<kind>-<stepId>` 規約 — パネルのモック用）
        const m = blockId.match(/^(material|tool|output)-(.+)$/);
        if (!m) return;
        const [, kind, step] = m as [string, "material" | "tool" | "output", string];
        const id = `entity_${blockId}_${name}`;
        setGraph((g) => ({
          ...g,
          entities: [
            ...g.entities,
            { id, label: name, kind, tableRef: { blockId, rowName: name }, attrs: [] },
          ],
          edges: [
            ...g.edges,
            kind === "output"
              ? { id: `g-${counter.current++}`, kind: "generates", source: step, target: id }
              : { id: `u-${counter.current++}`, kind: "used", source: id, target: step },
          ],
        }));
      }}
      onMoveEntityToTable={(entityNodeId) => {
        const entity = graph.entities.find((e) => e.id === entityNodeId);
        const step = owningStepOf(entityNodeId);
        if (!entity || entity.tableRef || !step) return;
        const blockId = `${entity.kind}-${step}`;
        setTables((all) => {
          const existing = all[blockId] ?? { blockId, headers: ["名前"], rows: [] };
          // ハイライトで紐付いた属性（key: value）は列として一緒に運ぶ（実アプリと同じ）
          const attrPairs = (entity.attrs ?? [])
            .filter((a) => a.entityId && a.label.includes(":"))
            .map((a) => {
              const i = a.label.indexOf(":");
              return [a.label.slice(0, i).trim(), a.label.slice(i + 1).trim()] as [string, string];
            });
          const headers = [...existing.headers];
          for (const [k] of attrPairs) if (!headers.includes(k)) headers.push(k);
          const paddedRows = existing.rows.map((r) => [...r, ...headers.slice(r.length).map(() => "")]);
          const newRow = headers.map((h, i) =>
            i === 0 ? entity.label : (attrPairs.find(([k]) => k === h)?.[1] ?? ""),
          );
          return { ...all, [blockId]: { ...existing, headers, rows: [...paddedRows, newRow] } };
        });
        // 本文 span は外れ、行由来の Entity になる（id も変わる）
        setGraph((g) => {
          const id = `entity_${blockId}_${entity.label}`;
          return {
            ...g,
            entities: g.entities.map((e) =>
              e.id === entityNodeId
                ? { ...e, id, entityId: undefined, tableRef: { blockId, rowName: e.label } }
                : e,
            ),
            edges: g.edges.map((e) => ({
              ...e,
              source: e.source === entityNodeId ? id : e.source,
              target: e.target === entityNodeId ? id : e.target,
            })),
          };
        });
      }}
      onMoveParamToTable={(stepId, entityId, key, value) => {
        const blockId = `param-${stepId}`;
        setTables((all) => {
          const existing = all[blockId] ?? { blockId, headers: [], rows: [[]] };
          return {
            ...all,
            [blockId]: {
              ...existing,
              headers: [...existing.headers, key],
              rows: existing.rows.map((r, i) => (i === 0 ? [...r, value] : [...r, ""])),
            },
          };
        });
        // span は外れる = step.params から消える
        setGraph((g) => ({
          ...g,
          steps: g.steps.map((s) =>
            s.id === stepId ? { ...s, params: s.params.filter((p) => p.entityId !== entityId) } : s,
          ),
        }));
      }}
    />
  );
}

export const InteractivePlayground: Story = {
  name: "Playground / 全操作",
  render: () => <Playground />,
};

// ── 段階（stage）行: [パラメータ] 表のデータ行が複数あるケース ──
// 段階＝表のデータ行 1 つ・行順＝段階順（stage-rows-contract.md）。
// Playground をそのまま流用するので、「段階を追加」ボタンは
// InteractivePlayground と同じ onAddRow で表の行を増やす

const MULTI_STAGE_GRAPH: FlowGraphData = {
  steps: [{ id: "s-heat", name: "焼成プロファイル", params: [] }],
  entities: [],
  edges: [],
};

const MULTI_STAGE_TABLES: Record<string, TableData> = {
  "param-s-heat": {
    blockId: "param-s-heat",
    headers: ["温度", "保持時間"],
    rows: [
      ["200C", "10min"],
      ["500C", "30min"],
      ["900C", "2h"],
    ],
  },
};

export const MultiStageParams: Story = {
  name: "段階（stage）行 / パラメータ表の複数行",
  render: () => <Playground initialGraph={MULTI_STAGE_GRAPH} initialTables={MULTI_STAGE_TABLES} />,
};

// ── 工程ノード（計画ノートの工程フロー）──
//
// plan-flow.ts が組む FlowStep.noteRef 付きノード。直線 3 工程（配合 → 焼成 → 保管）
// + 測定への分岐。noteRef の状態を 4 種（linked=state 無し / unlinked / duplicateName /
// trashed）で見せ、焼成の途中出力を「保管」が参照するが解決できない broken エッジも 1 本足す。

const PLAN_FLOW_GRAPH: FlowGraphData = {
  steps: [
    {
      id: "note:note-1",
      name: "配合",
      params: [{ label: "担当: 田中" }],
      noteRef: { noteId: "note-1", tableBlockId: "tbl-plan", rowIndex: 0, rowId: "row_0" },
    },
    {
      id: "note:note-2",
      name: "焼成",
      params: [{ label: "温度: 900C" }],
      noteRef: { noteId: "note-2", tableBlockId: "tbl-plan", rowIndex: 1, rowId: "row_1" },
    },
    {
      id: "row:tbl-plan:2",
      name: "測定A",
      params: [],
      noteRef: { noteId: null, tableBlockId: "tbl-plan", rowIndex: 2, state: "unlinked" },
    },
    {
      id: "row:tbl-plan:3",
      name: "測定B",
      params: [],
      noteRef: { noteId: null, tableBlockId: "tbl-plan", rowIndex: 3, state: "duplicateName" },
    },
    {
      id: "note:note-5",
      name: "保管",
      params: [],
      noteRef: { noteId: "note-5", tableBlockId: "tbl-plan", rowIndex: 4, state: "trashed" },
    },
  ],
  entities: [
    { id: "note:note-1#out1", label: "配合粉末", kind: "output", attrs: [] },
    { id: "note:note-2#broken:log", label: "焼成温度ログ", kind: "output", attrs: [] },
  ],
  edges: [
    { id: "g1", kind: "generates", source: "note:note-1", target: "note:note-1#out1" },
    { id: "u1", kind: "used", source: "note:note-1#out1", target: "note:note-2" },
    { id: "u2", kind: "used", source: "note:note-1#out1", target: "row:tbl-plan:2" },
    {
      id: "u3-broken",
      kind: "used",
      source: "note:note-2#broken:log",
      target: "note:note-5",
      broken: true,
    },
  ],
};

export const PlanFlowNodes: Story = {
  name: "工程ノード（計画ノートの工程フロー）",
  render: () => (
    <StepFlowView
      graph={PLAN_FLOW_GRAPH}
      onOpenNoteRef={(ref: FlowNoteRef, step: FlowStep) => console.log("onOpenNoteRef", ref, step)}
    />
  ),
};

// ── 予定の線（planned edges）── 4 状態を 1 画面で確認する ──
//
// 灰色の点線「予定」（配合 → 測定A、焼成 → 保管。まだ実績が無い/計画だけの状態）、
// forest 実線「計画どおり」（配合 → 焼成）、amber 実線「計画外」（測定A → 保管、
// 予定に無かった受け渡し）。connectNoteRefs を有効にして、工程ノード同士のドラッグ
// 接続（onConnectSteps）と予定の線の削除（onRemovePlannedEdge）も確認できる。

const PLAN_FLOW_PLANNED_EDGES_GRAPH: FlowGraphData = {
  steps: [
    { id: "note:note-1", name: "配合", params: [], noteRef: { noteId: "note-1", tableBlockId: "tbl-plan", rowIndex: 0 } },
    { id: "note:note-2", name: "焼成", params: [], noteRef: { noteId: "note-2", tableBlockId: "tbl-plan", rowIndex: 1 } },
    { id: "note:note-3", name: "測定A", params: [], noteRef: { noteId: "note-3", tableBlockId: "tbl-plan", rowIndex: 2, rowId: "row_2" } },
    { id: "note:note-4", name: "保管", params: [], noteRef: { noteId: "note-4", tableBlockId: "tbl-plan", rowIndex: 3 } },
  ],
  entities: [],
  edges: [
    // 予定の線（まだ実績が無い計画）
    { id: "pl1", kind: "planned", source: "note:note-1", target: "note:note-3", deletable: true },
    { id: "pl2", kind: "planned", source: "note:note-2", target: "note:note-4", deletable: true },
    // 計画どおり（予定と実績が一致した受け渡し）
    { id: "u1", kind: "used", source: "note:note-1", target: "note:note-2", plan: "asPlanned" },
    // 計画外（実績はあるが予定に無かった受け渡し）
    { id: "u2", kind: "used", source: "note:note-3", target: "note:note-4", plan: "unplanned" },
  ],
};

export const PlanFlowPlannedEdges: Story = {
  name: "予定の線（planned edges）",
  render: () => (
    <StepFlowView
      graph={PLAN_FLOW_PLANNED_EDGES_GRAPH}
      connectNoteRefs
      onConnectSteps={(producer, consumer) => {
        console.log("onConnectSteps", producer, consumer);
        return { error: null };
      }}
      onRemovePlannedEdge={(producer, consumer) => console.log("onRemovePlannedEdge", producer, consumer)}
      onOpenNoteRef={(ref: FlowNoteRef, step: FlowStep) => console.log("onOpenNoteRef", ref, step)}
    />
  ),
};

// ── マニュアル用（英語・パン作りの世界観）──
// manual/public/screenshots/plan-flow-planned_en.png の元。予定 / 計画どおり / 計画外 を 1 画面で。
// 状態は線の色と形・左下の凡例で読み、線の上の文字は利用者が付けた線の名前だけ

const PLAN_FLOW_MANUAL_GRAPH: FlowGraphData = {
  steps: [
    { id: "note:m-1", name: "Milling", params: [], noteRef: { noteId: "m-1", tableBlockId: "tbl-plan", rowIndex: 0 } },
    { id: "note:m-2", name: "Kneading", params: [], noteRef: { noteId: "m-2", tableBlockId: "tbl-plan", rowIndex: 1 } },
    { id: "note:m-3", name: "Proofing", params: [], noteRef: { noteId: "m-3", tableBlockId: "tbl-plan", rowIndex: 2 } },
    { id: "note:m-4", name: "Baking", params: [], noteRef: { noteId: "m-4", tableBlockId: "tbl-plan", rowIndex: 3 } },
    { id: "note:m-5", name: "Tasting", params: [], noteRef: { noteId: "m-5", tableBlockId: "tbl-plan", rowIndex: 4 } },
    { id: "note:m-6", name: "Levain build", params: [], noteRef: { noteId: "m-6", tableBlockId: "tbl-plan", rowIndex: 5 } },
  ],
  entities: [],
  edges: [
    { id: "u1", kind: "used", source: "note:m-1", target: "note:m-2", plan: "asPlanned", userLabel: "Flour" },
    { id: "u2", kind: "used", source: "note:m-2", target: "note:m-3", plan: "asPlanned", userLabel: "Dough" },
    { id: "pl1", kind: "planned", source: "note:m-3", target: "note:m-4", deletable: true, userLabel: "Shaped loaf" },
    { id: "pl2", kind: "planned", source: "note:m-4", target: "note:m-5", deletable: true },
    // 予定に無かった受け渡し（ルヴァンを別途仕込んで捏ねに使った）
    { id: "u3", kind: "used", source: "note:m-6", target: "note:m-2", plan: "unplanned", userLabel: "Levain" },
  ],
};

export const PlanFlowManual: Story = {
  name: "Manual (English, bread world)",
  render: () => (
    <StepFlowView
      graph={PLAN_FLOW_MANUAL_GRAPH}
      connectNoteRefs
      onConnectSteps={() => ({ error: null })}
      onRemovePlannedEdge={() => {}}
      onOpenNoteRef={() => {}}
    />
  ),
};

// ── 表ごとの帯（group）── plan-flow-groups.proposal.stories.tsx ストーリー 1 と同じ絵。
// 3 表（生地 2 行 / 焼成 2 行 / 評価 1 行）、計画どおり 3・計画外 1・予定 1

const PLAN_FLOW_GROUPS_GRAPH: FlowGraphData = {
  steps: [
    {
      id: "note:g-dough-a",
      name: "生地 A",
      params: [],
      noteRef: { noteId: "g-dough-a", tableBlockId: "tbl-dough", rowIndex: 0 },
      group: { id: "tbl-dough", label: "生地", index: 0 },
    },
    {
      id: "note:g-dough-b",
      name: "生地 B",
      params: [],
      noteRef: { noteId: "g-dough-b", tableBlockId: "tbl-dough", rowIndex: 1 },
      group: { id: "tbl-dough", label: "生地", index: 0 },
    },
    {
      id: "note:g-bake-1",
      name: "焼き 001",
      params: [],
      noteRef: { noteId: "g-bake-1", tableBlockId: "tbl-bake", rowIndex: 0 },
      group: { id: "tbl-bake", label: "焼成", index: 1 },
    },
    {
      id: "note:g-bake-2",
      name: "焼き 002",
      params: [],
      noteRef: { noteId: "g-bake-2", tableBlockId: "tbl-bake", rowIndex: 1 },
      group: { id: "tbl-bake", label: "焼成", index: 1 },
    },
    {
      id: "note:g-taste",
      name: "試食まとめ",
      params: [],
      noteRef: { noteId: "g-taste", tableBlockId: "tbl-eval", rowIndex: 0 },
      group: { id: "tbl-eval", label: "評価", index: 2 },
    },
  ],
  entities: [],
  edges: [
    { id: "gu1", kind: "used", source: "note:g-dough-a", target: "note:g-bake-1", plan: "asPlanned" },
    { id: "gu2", kind: "used", source: "note:g-dough-b", target: "note:g-bake-2", plan: "asPlanned" },
    { id: "gu3", kind: "used", source: "note:g-dough-a", target: "note:g-bake-2", plan: "unplanned" },
    { id: "gu4", kind: "used", source: "note:g-bake-1", target: "note:g-taste", plan: "asPlanned" },
    { id: "gpl1", kind: "planned", source: "note:g-bake-2", target: "note:g-taste", deletable: true },
  ],
};

export const PlanFlowGroups: Story = {
  name: "表ごとの帯（工程フロー）",
  render: () => (
    <StepFlowView
      graph={PLAN_FLOW_GROUPS_GRAPH}
      connectNoteRefs
      onConnectSteps={() => ({ error: null })}
      onRemovePlannedEdge={() => {}}
      onOpenNoteRef={() => {}}
    />
  ),
};

// ── マニュアル用（英語・パン作りの世界観）── 帯付きの絵の英語版
const PLAN_FLOW_GROUPS_MANUAL_GRAPH: FlowGraphData = {
  steps: [
    {
      id: "note:gm-dough-a",
      name: "Dough A",
      params: [],
      noteRef: { noteId: "gm-dough-a", tableBlockId: "tbl-dough", rowIndex: 0 },
      group: { id: "tbl-dough", label: "Dough", index: 0 },
    },
    {
      id: "note:gm-dough-b",
      name: "Dough B",
      params: [],
      noteRef: { noteId: "gm-dough-b", tableBlockId: "tbl-dough", rowIndex: 1 },
      group: { id: "tbl-dough", label: "Dough", index: 0 },
    },
    {
      id: "note:gm-bake-1",
      name: "Bake 001",
      params: [],
      noteRef: { noteId: "gm-bake-1", tableBlockId: "tbl-bake", rowIndex: 0 },
      group: { id: "tbl-bake", label: "Bake", index: 1 },
    },
    {
      id: "note:gm-bake-2",
      name: "Bake 002",
      params: [],
      noteRef: { noteId: "gm-bake-2", tableBlockId: "tbl-bake", rowIndex: 1 },
      group: { id: "tbl-bake", label: "Bake", index: 1 },
    },
    {
      id: "note:gm-taste",
      name: "Tasting",
      params: [],
      noteRef: { noteId: "gm-taste", tableBlockId: "tbl-eval", rowIndex: 0 },
      group: { id: "tbl-eval", label: "Tasting notes", index: 2 },
    },
  ],
  entities: [],
  edges: [
    { id: "gmu1", kind: "used", source: "note:gm-dough-a", target: "note:gm-bake-1", plan: "asPlanned" },
    { id: "gmu2", kind: "used", source: "note:gm-dough-b", target: "note:gm-bake-2", plan: "asPlanned" },
    { id: "gmu3", kind: "used", source: "note:gm-dough-a", target: "note:gm-bake-2", plan: "unplanned" },
    { id: "gmu4", kind: "used", source: "note:gm-bake-1", target: "note:gm-taste", plan: "asPlanned" },
    { id: "gmpl1", kind: "planned", source: "note:gm-bake-2", target: "note:gm-taste", deletable: true },
  ],
};

export const PlanFlowGroupsManual: Story = {
  name: "Groups: Manual (English, bread world)",
  render: () => (
    <StepFlowView
      graph={PLAN_FLOW_GROUPS_MANUAL_GRAPH}
      connectNoteRefs
      onConnectSteps={() => ({ error: null })}
      onRemovePlannedEdge={() => {}}
      onOpenNoteRef={() => {}}
    />
  ),
};

// ── 帯があっても動かせる・線に名前を付ける ──
// 帯付きの工程フローで、ノードを動かすと帯が付いてきて、並びが保存される（再読み込みで戻る）。
// 線を押すと「線に名前を付ける」。予定 / 計画どおり / 計画外 は線の色と形だけで示し、左下の凡例で読む
function PlanFlowEditableDemo() {
  const [labels, setLabels] = useState<Record<string, string>>({
    "note:g-dough-a->note:g-bake-1": "生成物",
  });
  const graph: FlowGraphData = {
    ...PLAN_FLOW_GROUPS_GRAPH,
    edges: PLAN_FLOW_GROUPS_GRAPH.edges.map((e) => {
      const key = `${e.source}->${e.target}`;
      return {
        ...e,
        pair: { from: e.source, to: e.target },
        ...(labels[key] ? { userLabel: labels[key] } : {}),
      };
    }),
  };
  return (
    <StepFlowView
      graph={graph}
      layoutScope="plan:storybook-editable"
      connectNoteRefs
      onConnectSteps={() => ({ error: null })}
      onRemovePlannedEdge={() => {}}
      onOpenNoteRef={() => {}}
      onSetEdgeLabel={(from, to, label) =>
        setLabels((prev) => {
          const next = { ...prev };
          if (label.trim()) next[`${from}->${to}`] = label.trim();
          else delete next[`${from}->${to}`];
          return next;
        })
      }
      edgeLabelSuggestions={[...new Set(Object.values(labels))]}
    />
  );
}

export const PlanFlowGroupsEditable: Story = {
  name: "表ごとの帯 + 手動配置 + 線の名前（工程フロー）",
  render: () => <PlanFlowEditableDemo />,
};

// ── つながり（線）のメモ ──
// メモのある線には付箋＋件数の印が付く（印を押すと小窓）。線を押すと、メニューに「メモ」が出る
// （削除できる線は「つながりを削除」の隣、メモだけが出る線はメモの項目だけのメニュー）。
// 対象は、順序のみの線と、手順が作った材料を別の手順が使う線（どちらの線を押しても同じ手順の組）。
// 手順が作っていない材料・道具の線は対象外（押しても何も起きない）。
// 同じ材料を 2 つ以上の手順が使うときは、手順→材料の線では組が決まらず対象外（押しても何も起きない）。
// 材料→使う手順の線を押すと、その手順との組にメモを付けられる（EdgeMemosSharedMaterial）。
// 工程グラフ（plan）は工程ノートの組。予定の線と実績の線は同じ組で、ノートがまだ無い行（row:）の線は対象外
// （EdgeMemosPlan）。
// 0 件の線に hover の「＋付箋」は出さない。書き始める入口は、線を押すと直接開くメモの小窓。
// 小窓の見出しの右に、その線の操作（名前を付ける・削除。2 回押して実行）が並ぶ。付け先の無い線は従来のメニュー。
// ステップの図では、小窓の上に「間にステップを入れる」「つながりを外す」が並ぶ。作ったステップの無い
// 材料・道具の線は、押すと「このステップから外す」（表の行が消えるもの＝試料C は 1 回目で確かめる）。
// 読むだけ（EdgeMemosReadOnly）は操作ボタンが出ない。
// 実アプリでは ActivityGraphEditor / PlanFlowEditor が useEdgeMemos で同じ口を渡す。

const EDGE_MEMO_NOTE_ID = "note-story";

function EdgeMemosDemo({
  readOnly = false,
  graphKind = "steps",
  graph = RICH_GRAPH,
  memos = STEP_EDGE_MEMOS,
}: {
  readOnly?: boolean;
  graphKind?: "steps" | "plan";
  graph?: FlowGraphData;
  memos?: CaptureEntry[];
}) {
  const [captureIndex, setCaptureIndex] = useState<CaptureIndex>({
    version: 1,
    updatedAt: "2026-10-30T00:00:00.000Z",
    captures: memos,
  });
  const { edgeMemos, popover } = useEdgeMemos({
    graphKind,
    graph,
    noteFileId: EDGE_MEMO_NOTE_ID,
    captureIndex,
    onCreateMemo: readOnly
      ? undefined
      : (text: string, edge: MemoSourceEdge) =>
          setCaptureIndex((prev) => ({
            ...prev,
            captures: [
              {
                id: `m${prev.captures.length + 1}`,
                text,
                createdAt: new Date().toISOString(),
                sourceNote: { fileId: EDGE_MEMO_NOTE_ID },
                sourceEdge: edge,
              },
              ...prev.captures,
            ],
          })),
    onOpenMemo: (id) => console.log("onOpenMemo", id),
  });
  return (
    <>
      <StepFlowView
        graph={graph}
        edgeMemos={edgeMemos}
        connectNoteRefs={graphKind === "plan"}
        onRemoveOrderEdge={(p, c) => console.log("onRemoveOrderEdge", p, c)}
        onRemovePlannedEdge={(p, c) => console.log("onRemovePlannedEdge", p, c)}
        onSetEdgeLabel={(p, c, label) => console.log("onSetEdgeLabel", p, c, label)}
        getStepEdgeActions={
          graphKind === "steps" && !readOnly
            ? (from, to) => ({
                onInsertNew: () => console.log("onInsertNew", from, to),
                movable: graph.steps.filter((s) => s.id !== from && s.id !== to).map((s) => ({ id: s.id, title: s.name })),
                onMoveHere: (id) => console.log("onMoveHere", id, from, to),
                onDetach: () => console.log("onDetach", from, to),
              })
            : undefined
        }
        getInputEdgeAction={
          graphKind === "steps" && !readOnly
            ? (entityId, stepId) => {
                const entity = graph.entities.find((e) => e.id === entityId);
                if (!entity || graph.edges.some((e) => e.kind === "generates" && e.target === entityId)) return null;
                return {
                  name: entity.label,
                  inTable: Boolean(entity.tableRef),
                  onRemove: () => console.log("onRemoveInput", entityId, stepId),
                };
              }
            : undefined
        }
      />
      {popover}
    </>
  );
}

const edgeMemo = (id: string, text: string, createdAt: string, sourceEdge: MemoSourceEdge): CaptureEntry => ({
  id,
  text,
  createdAt,
  sourceNote: { fileId: EDGE_MEMO_NOTE_ID },
  sourceEdge,
});

const STEP_EDGE_MEMOS: CaptureEntry[] = [
  edgeMemo("m1", "混合してから焼成まで 12 時間置く。乾燥が足りないと割れる。", "2026-10-30T09:00:00.000Z", {
    graph: "steps", from: "s-mix", to: "s-fire", fromLabel: "混合・分割", toLabel: "焼成",
  }),
  edgeMemo("m2", "バッチ A の質量を測り直した。", "2026-10-30T10:00:00.000Z", {
    graph: "steps", from: "s-mix", to: "s-fire", fromLabel: "混合・分割", toLabel: "焼成",
  }),
  edgeMemo("m3", "乾燥の後に計量する決まり。", "2026-10-30T11:00:00.000Z", {
    graph: "steps", from: "s-dry", to: "s-weigh", fromLabel: "乾燥", toLabel: "計量",
  }),
];

// 同じ材料（生地）を 2 つの手順（焼成・保管）が使う。手順→材料の線は対象外、材料→手順の線が対象
const SHARED_MATERIAL_GRAPH: FlowGraphData = {
  steps: [
    { id: "s-knead", name: "こねる", params: [] },
    { id: "s-bake", name: "焼成", params: [] },
    { id: "s-freeze", name: "冷凍保存", params: [] },
  ],
  entities: [{ id: "ent-dough", label: "生地", kind: "output", entityId: "ent_dough", attrs: [] }],
  edges: [
    { id: "g1", kind: "generates", source: "s-knead", target: "ent-dough" },
    { id: "u1", kind: "used", source: "ent-dough", target: "s-bake" },
    { id: "u2", kind: "used", source: "ent-dough", target: "s-freeze" },
  ],
};
const SHARED_MATERIAL_MEMOS: CaptureEntry[] = [
  edgeMemo("sm1", "焼く前に 30 分ねかせる。", "2026-10-30T09:00:00.000Z", {
    graph: "steps", from: "s-knead", to: "s-bake", fromLabel: "こねる", toLabel: "焼成",
  }),
];

// 工程グラフ: 予定の線・実績の線は同じ組。row: の端点（ノート未作成）の線は対象外
const PLAN_EDGE_MEMOS_GRAPH: FlowGraphData = {
  steps: [
    { id: "note:note-1", name: "配合", params: [], noteRef: { noteId: "note-1", tableBlockId: "tbl-plan", rowIndex: 0 } },
    { id: "note:note-2", name: "焼成", params: [], noteRef: { noteId: "note-2", tableBlockId: "tbl-plan", rowIndex: 1 } },
    { id: "note:note-3", name: "測定A", params: [], noteRef: { noteId: "note-3", tableBlockId: "tbl-plan", rowIndex: 2 } },
    { id: "row:tbl-plan:3", name: "保管（ノート未作成）", params: [], noteRef: { noteId: null, tableBlockId: "tbl-plan", rowIndex: 3, rowId: "row_3", state: "unlinked" } },
  ],
  entities: [],
  edges: [
    // 配合 → 焼成: 予定と実績が一致（同じ組）
    { id: "pl1", kind: "planned", source: "note:note-1", target: "note:note-2", deletable: true, pair: { from: "note:note-1", to: "note:note-2" } },
    { id: "u1", kind: "used", source: "note:note-1", target: "note:note-2", plan: "asPlanned", pair: { from: "note:note-1", to: "note:note-2" } },
    // 焼成 → 測定A: 予定だけ
    { id: "pl2", kind: "planned", source: "note:note-2", target: "note:note-3", deletable: true, pair: { from: "note:note-2", to: "note:note-3" } },
    // 測定A → 保管（ノート未作成）: row: の端点でも、行の安定 ID で組が決まるのでメモを付けられる
    { id: "pl3", kind: "planned", source: "note:note-3", target: "row:tbl-plan:3", deletable: true, pair: { from: "note:note-3", to: "row:tbl-plan:3" } },
  ],
};
const PLAN_EDGE_MEMOS: CaptureEntry[] = [
  edgeMemo("pm1", "配合から焼成までの間に 1 日置く。", "2026-10-30T09:00:00.000Z", {
    graph: "plan", from: "row_0", to: "row_1", fromLabel: "配合", toLabel: "焼成",
  }),
  edgeMemo("pm2", "保管の場所を先に押さえる。", "2026-10-30T09:30:00.000Z", {
    graph: "plan", from: "row_2", to: "row_3", fromLabel: "測定A", toLabel: "保管（ノート未作成）",
  }),
];

export const EdgeMemos: Story = {
  name: "線にメモ（印・メニュー・小窓）",
  render: () => <EdgeMemosDemo />,
};

export const EdgeMemosReadOnly: Story = {
  name: "線にメモ（読むだけ: アーカイブ・ゴミ箱のノート）",
  render: () => <EdgeMemosDemo readOnly />,
};

export const EdgeMemosSharedMaterial: Story = {
  name: "線にメモ（同じ材料を 2 つの手順が使う）",
  render: () => <EdgeMemosDemo graph={SHARED_MATERIAL_GRAPH} memos={SHARED_MATERIAL_MEMOS} />,
};

export const EdgeMemosPlan: Story = {
  name: "線にメモ（工程グラフ: 予定の線・実績の線・ノート未作成の線）",
  render: () => <EdgeMemosDemo graphKind="plan" graph={PLAN_EDGE_MEMOS_GRAPH} memos={PLAN_EDGE_MEMOS} />,
};

// ── ステップのメモ（カードの印） ──
// ブロックに付けたメモ（sourceNote.blockId）の件数が、そのステップのカードのタイトル帯に印で出る。
// 押すとメモの小窓が開く。0 件のステップには出さない。実アプリでは ActivityGraphEditor が
// useStepMemos で同じ口を渡す。

function StepMemosDemo({ readOnly = false }: { readOnly?: boolean }) {
  const mk = (id: string, text: string, createdAt: string, blockId: string, blockText: string): CaptureEntry => ({
    id,
    text,
    createdAt,
    sourceNote: { fileId: EDGE_MEMO_NOTE_ID, blockId, blockText },
  });
  const [captureIndex, setCaptureIndex] = useState<CaptureIndex>({
    version: 1,
    updatedAt: "2026-10-30T00:00:00.000Z",
    captures: [
      mk("sm1", "焼成の温度は炉の癖で 10 度ずれる。", "2026-10-30T09:00:00.000Z", "s-fire", "焼成"),
      mk("sm2", "昇温は 3 時間かけた。", "2026-10-30T10:00:00.000Z", "s-fire", "焼成"),
      mk("sm3", "計量は乾燥の後。", "2026-10-30T11:00:00.000Z", "s-weigh", "計量"),
    ],
  });
  const { stepMemos, popover } = useStepMemos({
    graph: RICH_GRAPH,
    noteFileId: EDGE_MEMO_NOTE_ID,
    captureIndex,
    onCreateMemo: readOnly
      ? undefined
      : (text, block) =>
          setCaptureIndex((prev) => ({
            ...prev,
            captures: [
              mk(`sm${prev.captures.length + 1}`, text, new Date().toISOString(), block.blockId, block.blockText),
              ...prev.captures,
            ],
          })),
    onOpenMemo: (id) => console.log("onOpenMemo", id),
  });
  return (
    <>
      <StepFlowView graph={RICH_GRAPH} stepMemos={stepMemos} />
      {popover}
    </>
  );
}

export const StepMemos: Story = {
  name: "ステップにメモ（カードの印・小窓）",
  render: () => <StepMemosDemo />,
};

export const StepMemosReadOnly: Story = {
  name: "ステップにメモ（読むだけ: アーカイブ・ゴミ箱のノート）",
  render: () => <StepMemosDemo readOnly />,
};
