// 自分で置いたのではない MCP の画面（mcpApp ブロック）に、「開くまで読み込まない」印を付ける。
//
// 自分のノートの mcpApp ブロックは、開いたときに登録済みのサーバーへ接続して画面を読み込む。
// ブロックの中身（どのサーバーの・どの道具の画面を・どんな入力で開くか）を他人が決められる経路では、
// ノートに入れる前にここを通す。印の付いたパネルは、利用者が「画面を開く」を押すまで読み込まない
// （view.tsx）。押すと印は消え、以後はふつうのパネルになる。
//
// 通す経路（他人が中身を決められるもの）:
//   - 共有ノートの取り込み（fork）・テンプレートの差し込み・提案や改訂案の取り込み
//   - 共有の画面からのコピー・ドラッグ（blocks/shared-slice-gate.ts が同じ印を付ける）
// 外からの貼り付けは mcpApp を残さないので、ここは通らない。
// 外の AI が MCP の道具で置くパネル（src/mcp/app-panel-blocks.ts）は、置く時点で同じ印を付けている。
//
// 印の値は 1 種類だけ使う（MCP_APP_OPEN_GATE_AI）。

import { MCP_APP_OPEN_GATE_AI } from "./panel-props";

type BlockLike = {
  type?: unknown;
  props?: unknown;
  children?: unknown;
};

/**
 * ブロックの木の中の mcpApp すべてに印を付けた写しを返す（元の木は変えない）。
 * mcpApp が 1 つも無ければ、元の配列をそのまま返す。
 */
export function gateForeignPanels<T>(blocks: readonly T[]): T[] {
  let changed = false;
  const visit = (block: T): T => {
    if (!block || typeof block !== "object") return block;
    const b = block as BlockLike;
    let next: BlockLike = b;
    if (b.type === "mcpApp") {
      const props = (b.props && typeof b.props === "object" ? b.props : {}) as Record<string, unknown>;
      if (props.openGate !== MCP_APP_OPEN_GATE_AI) {
        next = { ...next, props: { ...props, openGate: MCP_APP_OPEN_GATE_AI } };
        changed = true;
      }
    }
    if (Array.isArray(b.children) && b.children.length > 0) {
      const before = changed;
      changed = false;
      const children = (b.children as T[]).map(visit);
      if (changed) next = { ...next, children };
      changed = changed || before;
    }
    return next as T;
  };
  const out = blocks.map(visit);
  return changed ? out : (blocks as T[]);
}

/** ブロックの木に mcpApp があるか。 */
export function hasMcpAppPanel(blocks: readonly unknown[]): boolean {
  const stack: unknown[] = [...blocks];
  for (let b = stack.pop(); b !== undefined; b = stack.pop()) {
    if (!b || typeof b !== "object") continue;
    const block = b as BlockLike;
    if (block.type === "mcpApp") return true;
    if (Array.isArray(block.children)) stack.push(...block.children);
  }
  return false;
}
