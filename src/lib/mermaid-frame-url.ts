// 枠の中で読む専用 bundle の URL（Vite の ?worker&url。別ファイルとして出る）
//
// このファイルは lib/mermaid-render.ts が最初の描画のときだけ動的に import する。
// テストは枠そのものを差し替えるので、ここは読まれない。
import frameUrl from "./mermaid-frame-entry.ts?worker&url";

export default frameUrl;
