// 描画の枠（CSP 付きの見えない iframe）の中で読まれる専用 bundle の入口
//
// mermaid をここで丸ごと読み、親（lib/mermaid-render.ts）からの postMessage で描く。
// mermaid は renderer が親の document.body を直接引くため、描画先だけ iframe に変えても動かない。
// そこで mermaid ごと iframe の window の中で動かし、その文書の CSP（外への読み込みを全部止める）の下で描く。
// この bundle はメインの bundle には入らない（Vite の ?worker&url で別ファイルになり、最初の描画のときだけ読まれる）。

import mermaid from "mermaid";
import { createFrameHandler, type FrameRequest, type FrameResponse } from "./mermaid-frame-core";

let violations = 0;
document.addEventListener("securitypolicyviolation", () => {
  violations += 1;
});

const handle = createFrameHandler(mermaid as never, () => violations);
const origin = window.origin;

function post(message: FrameResponse): void {
  window.parent.postMessage(message, origin);
}

window.addEventListener("message", (event: MessageEvent) => {
  // 親（この枠を作った文書）からだけ受ける
  if (event.source !== window.parent || event.origin !== origin) return;
  const data = event.data as Partial<FrameRequest> | null;
  if (!data || data.type !== "render" || typeof data.id !== "number" || typeof data.source !== "string") return;
  void handle(data as FrameRequest).then(post);
});

post({ type: "ready" });
