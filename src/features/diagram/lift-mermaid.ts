// Markdown から読んだブロックのうち、言語が mermaid のコードブロックを diagram ブロックにする（純ロジック）
//
// Markdown の取り込み・エディタへの貼り付け・AI の回答のノートへの挿入は、どれも
// parseMarkdownToBlocksWithMath を通る。そこで 1 回だけ読み替えれば全経路に効く。
// diagram → Markdown（```mermaid）→ diagram で文が変わらないようにする。

/** コードブロックの中身（text の連結） */
function codeText(block: any): string {
  const c = block?.content;
  if (!Array.isArray(c)) return "";
  return c.map((x: any) => (typeof x?.text === "string" ? x.text : "")).join("");
}

export function liftMermaidBlocks(blocks: any[]): any[] {
  return (blocks ?? []).map((b) => {
    if (!b || typeof b !== "object") return b;
    const children = Array.isArray(b.children) && b.children.length > 0 ? liftMermaidBlocks(b.children) : b.children;
    if (b.type === "codeBlock" && String(b.props?.language ?? "").toLowerCase() === "mermaid") {
      return { id: b.id, type: "diagram", props: { source: codeText(b), kind: "mermaid" }, children: children ?? [] };
    }
    return children === b.children ? b : { ...b, children };
  });
}
