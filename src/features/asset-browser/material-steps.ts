// 素材（画像・データなど）から、それを置いたステップと、そこへ至るステップの条件をさかのぼる純粋関数。
//
// - 正本はノートの本文と「前のステップ」のつながり（informed_by）。読むだけで、保存はしない
// - 並び順から前のステップを推測しない。つながれていなければ、素材のあるステップだけを返す
// - 出すのは素材へたどり着く道だけ。途中で分かれた別の道は入れない

import { computeStepFields } from "../../blocks/step/step-fields";
import { pythonOutputImageIds } from "../python-block/python";
import type { BlockLink } from "../../lib/block-link-types";
import type { MediaIndexEntry } from "./media-index";

export type StepCondition = { name: string; value: string };

export type MaterialStep = {
  /** 一覧の中で一意な鍵 */
  key: string;
  noteId: string;
  stepId: string;
  title: string;
  conditions: StepCondition[];
  /** 素材がこのステップの中にある */
  hasMaterial: boolean;
  /** ほかのノートのステップ。その先はたどらない */
  otherNoteTitle?: string;
  /** すぐ上の行から続いていないとき、どのステップから来たか（題） */
  from: string[];
};

/** 途切れずに続くステップのまとまり。道が分かれる・合わさるところで切れる */
export type StepRun = MaterialStep[];

/** ノートの 1 ページ目のうち、読むところだけ */
export type StepPage = {
  blocks?: any[];
  labels?: Record<string, string>;
  mediaInlineLabels?: Record<string, { label: string; entityId: string }>;
  provLinks?: BlockLink[];
};
type Material = Pick<MediaIndexEntry, "fileId" | "url">;

/** この種類の素材には、ステップの一覧を出さない（ステップで得たものではない） */
export function canHaveSteps(entry: Pick<MediaIndexEntry, "type">): boolean {
  return entry.type !== "url" && entry.type !== "memo" && entry.type !== "conversation";
}

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content.map((c: any) => (typeof c?.text === "string" ? c.text : textOf(c?.content))).join("");
}

function isMaterialBlock(block: any, material: Material, usedBlockIds: ReadonlySet<string>): boolean {
  if (usedBlockIds.has(block.id)) return true;
  const props = block.props ?? {};
  if (material.url && props.url === material.url) return true;
  if (block.type === "mcpApp") return props.snapshotFileId === material.fileId;
  // Python ブロックの残した図
  return block.type === "python" && pythonOutputImageIds(props.output).includes(material.fileId);
}

function readConditions(page: StepPage, stepId: string): StepCondition[] {
  const fields = computeStepFields({
    doc: page.blocks ?? [],
    labels: new Map(Object.entries(page.labels ?? {})),
    stepId,
    mediaLabels: new Map(Object.entries(page.mediaInlineLabels ?? {})),
  });
  const out: StepCondition[] = fields.conditions.map((c) => ({ name: c.name.trim(), value: c.value.trim() }));
  fields.stages?.headers.forEach((name, col) => {
    const values = fields.stages!.rows.map((r) => r[col]?.trim() || "–");
    if (values.some((v) => v !== "–")) out.push({ name: name.trim(), value: values.join(" → ") });
  });
  return out.filter((c) => c.value);
}

/** 素材のあるステップと、そこへ至るステップを、古いほうから並べて返す。ステップの中に無ければ空 */
export function collectMaterialSteps(
  noteId: string,
  page: StepPage,
  material: Material,
  usedBlockIds: ReadonlySet<string>,
): StepRun[] {
  const steps = new Map<string, any>();
  const targets = new Set<string>();
  const walk = (blocks: any[] | undefined, stepId: string | null) => {
    for (const b of blocks ?? []) {
      if (!b || typeof b !== "object") continue;
      if (b.type === "step") steps.set(b.id, b);
      else if (stepId && isMaterialBlock(b, material, usedBlockIds)) targets.add(stepId);
      walk(b.children, b.type === "step" ? b.id : stepId);
    }
  };
  walk(page.blocks, null);
  if (targets.size === 0) return [];

  const order = new Map([...steps.keys()].map((id, i) => [id, i]));
  const external = new Map<string, BlockLink>();
  const previous = new Map<string, Set<string>>();
  for (const link of page.provLinks ?? []) {
    if (link?.type !== "informed_by" || !steps.has(link.sourceBlockId)) continue;
    let key = link.targetBlockId;
    if (link.targetNoteId && link.targetNoteId !== noteId) {
      key = JSON.stringify([link.targetNoteId, link.targetBlockId]);
      external.set(key, link);
    } else if (!steps.has(key) || key === link.sourceBlockId) continue;
    const set = previous.get(link.sourceBlockId) ?? new Set<string>();
    previous.set(link.sourceBlockId, set.add(key));
  }
  // 別のノートから受け取ったものを先に、同じノートの中は本文の順に
  const previousOf = (id: string) =>
    [...(previous.get(id) ?? [])].sort((a, b) => (order.get(a) ?? -1) - (order.get(b) ?? -1));

  // 前のステップを出し終えてから自分を出す。長くつながったノートでも止まらないよう、再帰にしない
  const sorted: string[] = [];
  const seen = new Set<string>();
  const stack = [...targets].reverse().map((id) => ({ id, done: false }));
  while (stack.length) {
    const { id, done } = stack.pop()!;
    if (done) {
      sorted.push(id);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push({ id, done: true });
    for (const p of previousOf(id).reverse()) if (!seen.has(p)) stack.push({ id: p, done: false });
  }

  const nextCount = new Map<string, number>();
  for (const id of sorted) for (const p of previousOf(id)) nextCount.set(p, (nextCount.get(p) ?? 0) + 1);

  const titleOf = (id: string) => external.get(id)?.targetStepTitle?.trim() ?? textOf(steps.get(id)?.content).trim();
  const runs: StepRun[] = [];
  sorted.forEach((id, i) => {
    const link = external.get(id);
    const prev = previousOf(id);
    const continues = prev.length === 1 && prev[0] === sorted[i - 1] && nextCount.get(prev[0]) === 1;
    const step: MaterialStep = {
      key: id,
      noteId: link?.targetNoteId ?? noteId,
      stepId: link?.targetBlockId ?? id,
      title: titleOf(id),
      conditions: link ? [] : readConditions(page, id),
      hasMaterial: targets.has(id),
      ...(link ? { otherNoteTitle: link.targetNoteTitle?.trim() ?? "" } : {}),
      from: continues ? [] : prev.map(titleOf),
    };
    if (continues) runs[runs.length - 1].push(step);
    else runs.push([step]);
  });
  return runs;
}

/** 畳まずに全部出すステップの数 */
export const MAX_OPEN_STEPS = 5;

export type StepRow = { step: MaterialStep } | { hidden: MaterialStep[] };

/**
 * 長い一覧の途中を畳む。まとまりの両端と素材のあるステップは残すので、
 * 道の始まり・合わさるところ・素材の直前は、畳んだままでも読める
 */
export function foldRun(run: StepRun, fold: boolean): StepRow[] {
  const rows: StepRow[] = [];
  let hidden: MaterialStep[] = [];
  const flush = () => {
    // 1 つだけなら、畳んでも場所は変わらない
    if (hidden.length === 1) rows.push({ step: hidden[0] });
    else if (hidden.length > 1) rows.push({ hidden });
    hidden = [];
  };
  run.forEach((step, i) => {
    const keep = !fold || i === 0 || i === run.length - 1 || step.hasMaterial || run[i + 1]?.hasMaterial;
    if (!keep) {
      hidden.push(step);
      return;
    }
    flush();
    rows.push({ step });
  });
  flush();
  return rows;
}
