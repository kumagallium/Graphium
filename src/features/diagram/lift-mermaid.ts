// Markdown から読んだブロックのうち、言語が mermaid のコードブロックを diagram ブロックにする（純ロジック）
//
// Markdown の取り込み・エディタへの貼り付け・AI の回答のノートへの挿入は、どれも
// parseMarkdownToBlocksWithMath を通る。そこで 1 回だけ読み替えれば全経路に効く。
// diagram → Markdown（```mermaid）→ diagram で文が変わらないようにする。
//
// 本体は lib 側に置く（外から来た貼り付けも同じ読み替えを使い、lib は features に依存しないため）。

export { liftMermaidBlocks } from "../../lib/markdown-block-allowlist";
