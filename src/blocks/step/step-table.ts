// ステップの中の表を探す。画面の部品（React）に依存しない —
// 手順の抽出は MCP サーバーでも動くので、step-io.ts（書き込み・React を引く）から分けている。

export function findBlockById(blocks: any[], blockId: string): any | null {
  for (const b of blocks ?? []) {
    if (!b || typeof b !== "object") continue;
    if (b.id === blockId) return b;
    if (Array.isArray(b.children)) {
      const hit = findBlockById(b.children, blockId);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * step 配下から、指定ラベルの付いたテーブルを探す。
 * グラフや履歴からの追加を「表に書く」形にするときの受け皿を見つけるのに使う。
 * material / tool / output は行が育つ表、attribute は列（キー）に加え行（段階）も育つパラメータ表。
 */
export function findLabeledTableInStep(
  doc: any[],
  labels: Map<string, string> | undefined,
  stepBlockId: string,
  label: "material" | "tool" | "output" | "attribute",
): string | null {
  const step = findBlockById(doc, stepBlockId);
  if (!step || !labels) return null;
  let found: string | null = null;
  const visit = (blocks: any[]) => {
    for (const b of blocks ?? []) {
      if (found) return;
      if (b?.type === "table" && b.id && labels.get(b.id) === label) {
        found = b.id;
        return;
      }
      // 入れ子 step の中のテーブルは、その step のものなので降りない
      if (Array.isArray(b?.children) && b.type !== "step") visit(b.children);
    }
  };
  visit(step.children ?? []);
  return found;
}
