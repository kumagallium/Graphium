// 隔離ページの URL を「切符」で受け取る端末のための置き場（src/lib/in-process-backend.ts と対）。
//
// ふつうは、隔離ページは HTTP のバックエンドの決まった URL にある。バックエンドが画面と同じプロセスで動く端末には
// その口が無いので、アプリの外側（Rust）が枠 1 つごとに 1 回限りの URL と証明を出す。
// 証明は、枠に出たのが本当にその口のページかを、HTML や表を渡す前に確かめるためのもの
// （アプリが裏に回った間に、別のアプリが同じポートを取ることがありうる）。
// 登録が無ければ、これまでどおり決まった URL を使う。依存を持たせないこと。

/** 隔離した枠を使う機能。端末ごとに、どれを出せるかが違う */
export type FrameSurface = "html" | "mcp" | "python";

export type FrameTicket = { url: string; proof: string };

export type FrameTicketIssuer = {
  surfaces: ReadonlySet<FrameSurface>;
  issue(request: { connect: readonly string[]; resource: readonly string[] }): Promise<FrameTicket>;
  /** Python の隔離ページの切符。通信先は外側が決める（同梱の実行環境だけ） */
  issuePython(): Promise<FrameTicket>;
};

let issuer: FrameTicketIssuer | null = null;

/** 登録する。null で外す。描画前に呼ぶこと */
export function setFrameTicketIssuer(next: FrameTicketIssuer | null): void {
  issuer = next;
}

export function getFrameTicketIssuer(): FrameTicketIssuer | null {
  return issuer;
}
