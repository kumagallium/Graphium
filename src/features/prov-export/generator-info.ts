// ──────────────────────────────────────────────
// 「どの版のコードが組み立てたか」の記録（書き出し・固定の記録に添える）
//
// 手順のグラフ（PROV）は保存されたノートから生成のコードが毎回組み立てる。
// 同じノートでも生成コードの版が違えば出力が変わりうるので、版を残しておく。
// - appVersion: アプリの版（package.json の version）
// - projectionVersion: 投影ロジックの版（PROCESS_INDEX_VERSION）
// 純関数。MCP の Node バンドルからも通る（JSON の import は esbuild が束ねる）。
// ──────────────────────────────────────────────

// 版だけを名前で import する（MCP のバンドルに package.json を丸ごと入れないため）
import { version as appVersion } from "../../../package.json";
import { PROCESS_INDEX_VERSION } from "../network-graph/process-index-version";

export type GeneratorInfo = { appVersion: string; projectionVersion: number };

export function getGeneratorInfo(): GeneratorInfo {
  return { appVersion, projectionVersion: PROCESS_INDEX_VERSION };
}
