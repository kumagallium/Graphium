// 本文へステップを足す場所と、つなぐ相手（前のステップ）を決める
//
// ステップは書いた順に続くことが多いので、足したときに前のステップとつないで渡す。
// あとから並び順を見て線を推定することはしない（足した瞬間の操作だけ）。
// 線は題の横の「前のステップ」に出るので、違うときはその場で外せる。

export type StepInsertPlan = {
  /** このブロックの隣へ入れる */
  referenceId: string;
  /** つなぐ相手。無ければつながない */
  previousStepId: string | null;
};

type FoundBlock = {
  block: any;
  siblings: any[];
  index: number;
  /** 自分を含む、いちばん近いステップ */
  step: any | null;
};

function findBlock(list: any[], id: string, step: any | null = null): FoundBlock | null {
  for (let index = 0; index < (list ?? []).length; index++) {
    const block = list[index];
    if (!block || typeof block !== "object") continue;
    const nearest = block.type === "step" ? block : step;
    if (block.id === id) return { block, siblings: list, index, step: nearest };
    const hit = Array.isArray(block.children) ? findBlock(block.children, id, nearest) : null;
    if (hit) return hit;
  }
  return null;
}

/** 同じ並びで、手前にあるいちばん近いステップ。見出しを挟んだら別の流れとみなして null */
function previousSiblingStep(siblings: any[], index: number): any | null {
  for (let i = index; i >= 0; i--) {
    if (siblings[i]?.type === "step") return siblings[i];
    if (siblings[i]?.type === "heading") return null;
  }
  return null;
}

/**
 * 次のステップの入れ先。
 * - ステップの中（題も含む）: そのステップの直後に、同じ階層で入れてつなぐ
 * - ステップの外: カーソルの直後に入れ、同じ並びの手前のステップとつなぐ
 */
export function planNextStep(doc: any[], cursorBlockId: string): StepInsertPlan {
  const found = findBlock(doc, cursorBlockId);
  if (found?.step) return { referenceId: found.step.id, previousStepId: found.step.id };
  const previous = found ? previousSiblingStep(found.siblings, found.index) : null;
  return { referenceId: cursorBlockId, previousStepId: previous?.id ?? null };
}

/** 自分か子孫にステップを含むか */
function hasStep(blocks: any[]): boolean {
  return (blocks ?? []).some((b) => b?.type === "step" || hasStep(b?.children ?? []));
}

/**
 * ステップを含むブロック（テンプレートなど）を挿すときの、外へ出す先。
 * ステップの中（題も含む）へそのまま挿すと、ステップの中にステップができる。
 * そのときだけ、いちばん近いステップを返す（その直後＝同じ階層に挿す。「次のステップ」と同じ入れ方）。
 * 当てはまらなければ null（カーソルの位置にそのまま挿してよい）
 */
export function enclosingStepForStepBlocks(doc: any[], cursorBlockId: string, blocks: any[]): any | null {
  if (!hasStep(blocks)) return null;
  return findBlock(doc, cursorBlockId)?.step ?? null;
}

/** スラッシュだけの空の段落を片付けてよいか。ステップの中身が空になるときは残す */
export function canRemoveEmptyLine(doc: any[], blockId: string): boolean {
  const found = findBlock(doc, blockId);
  if (!found || found.block.type === "step" || (found.block.children ?? []).length > 0) return false;
  return !(found.step && found.siblings === found.step.children && found.siblings.length === 1);
}

// スラッシュメニューの項目はエディタしか受け取らず、リンクの置き場（React の Context）に届かない。
// つなぐ相手をここに預け、足されたステップが最初に描かれたときに受け取ってつなぐ
const pendingPrevious = new Map<string, string>();

export function requestPreviousStep(newStepId: string, previousStepId: string): void {
  pendingPrevious.set(newStepId, previousStepId);
}

/** 預けた相手を受け取る（1 回だけ） */
export function takePreviousStep(newStepId: string): string | null {
  const previous = pendingPrevious.get(newStepId) ?? null;
  pendingPrevious.delete(newStepId);
  return previous;
}
