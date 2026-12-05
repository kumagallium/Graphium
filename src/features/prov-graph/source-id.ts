// 出どころ ID の種類判定（MCP とチャットの道具で共有する。ファイルシステム非依存）

/**
 * 出どころ ID が外部資料（ノートでないもの）か。
 * 接頭辞は network-graph/external-source.ts の PREFIXES と同じ 9 種（conversation:・shared:・
 * data:・image: を含む）。テストで両者が食い違わないことを固定している
 */
export function isExternalSourceId(id: string): boolean {
  return /^(pdf|document|url|chat|memo|conversation|shared|data|image):/.test(id);
}
