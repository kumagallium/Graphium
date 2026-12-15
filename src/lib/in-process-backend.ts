// 同じプロセスの中で動くバックエンドの置き場。
//
// ふつうは、画面は HTTP でバックエンドに話す（Web 版は同じオリジン、デスクトップ版は sidecar）。
// 待ち受けのソケットを持てない環境では、バックエンドを画面と同じプロセスで動かし、
// Request を受けて Response を返す関数として直接呼ぶ。ここはその関数を 1 つ預かるだけ。
//
// ここに乗るのは fetch で送る要求だけ。URL をブラウザに渡して読ませる経路は乗らない:
//   - 枠（iframe）: mcp-apps/sandbox.ts の sandboxSrc・python-block/python.ts の pythonSandboxSrc・パネルの専用オリジン
//   - 画像: asset-browser/reader-image-src.ts（本文の <img src> を image-proxy の URL にする）
//   - PDF: asset-browser/PdfViewer.tsx（pdf-proxy の URL を pdf.js に渡す）
// 登録する配布形を足すときは、この 3 つを別の渡し方（中身を取ってから渡す）に替える必要がある。
// サーバー側の合言葉の関所（GRAPHIUM_AUTH_TOKEN）も、この経路では合言葉が付かない前提で組むこと。
//
// 今はどの配布形でも登録していない（登録が無ければ、これまでどおり HTTP で送る）。
// 依存を持たせないこと: platform.ts と api-auth-fetch.ts の両方から読む。

/** Request を受けて Response を返すバックエンド（Hono の `app.fetch` と同じ形） */
export type InProcessBackend = (request: Request) => Response | Promise<Response>;

let backend: InProcessBackend | null = null;

/** 登録する。null で外す。描画前（fetch を包むのと同じ時機）に呼ぶこと */
export function setInProcessBackend(next: InProcessBackend | null): void {
  backend = next;
}

/** 登録されていれば返す */
export function getInProcessBackend(): InProcessBackend | null {
  return backend;
}
