// 隔離ページの枠が、自分で別のページへ遷移していないかを見張る（MCP Apps のパネルと HTML の画面で共通）
//
// 枠の HTML は隔離ページが document.write で書く。その HTML が `location.href = 'http://外部/'` や
// meta refresh で枠を別のページへ移すと、枠は外部のページになるが、親は気づけない
// （親の画面には「外への通信は止めている」と出し続けてしまう）。遷移を 2 つの目で見る:
//
//  1. load の回数。隔離ページの load と、document.close の load の 2 回が普通。3 回目以降は遷移か、
//     枠の中での document.open の書き直し（どちらも閉じてよい）。ただし、HTML を書いている最中の
//     同期の遷移（`<script>location.href=…</script>`）は document.close の load を奪うので、
//     回数は普通と同じ 2 回になる。回数だけでは見分けられない
//  2. 生きている印（heartbeat）。隔離ページは HTML を書いたあと、タイマー（document.open を越えて残る）で
//     {type: ALIVE, token} を打ち続ける。token は隔離ページの関数の中だけが知っていて、枠の HTML の
//     スクリプトからは読めない。別のページへ遷移した枠は新しい Window になるので、token を知らず、
//     タイマーも止まる。印が一定時間来なければ、遷移したとみなす（HTML の側が印を止めても閉じる側に倒れる）

/** 隔離ページ → 親（HTML を書いたあと、1 秒ごと。ready の token と同じ値を持つ） */
export const SANDBOX_ALIVE_TYPE = "graphium:mcp-sandbox-alive";
/** 隔離ページの load と document.close の load。これを超えたら遷移とみなす */
export const FRAME_MAX_LOADS = 2;
/** 印がこの時間来なければ遷移とみなす（ms）。タイマーの遅れや、枠の一時的な重さを見込む */
export const FRAME_ALIVE_TIMEOUT_MS = 6000;
/** 見張りの確認の間隔（ms） */
const CHECK_INTERVAL_MS = 1000;

/** ready のメッセージから token を取る（文字列でなければ null） */
export function sandboxTokenOf(data: unknown): string | null {
  const token = (data as { token?: unknown } | null)?.token;
  return typeof token === "string" && token.length > 0 && token.length <= 128 ? token : null;
}

export type FrameWatch = { dispose(): void };

/**
 * HTML を渡した直後に始める。印が途切れたら onLost を 1 回だけ呼ぶ。
 * 枠が見えていない間（別のタブなど）はタイマーが間引かれるので、見えるようになってからやり直して数える。
 */
export function startFrameWatch(options: {
  frameWindow: Window;
  token: string;
  onLost: () => void;
  timeoutMs?: number;
  now?: () => number;
  /** テスト用: 文書が見えているか */
  isVisible?: () => boolean;
}): FrameWatch {
  const { frameWindow, token, onLost } = options;
  const timeoutMs = options.timeoutMs ?? FRAME_ALIVE_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  const isVisible = options.isVisible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
  let lastBeat = now();
  let lost = false;

  const lose = () => {
    if (lost) return;
    lost = true;
    dispose();
    onLost();
  };
  const onMessage = (event: MessageEvent) => {
    if (event.source !== frameWindow) return;
    const data = event.data as { type?: unknown; token?: unknown } | null;
    if (!data || data.type !== SANDBOX_ALIVE_TYPE || data.token !== token) return;
    lastBeat = now();
  };
  const onVisibility = () => {
    if (isVisible()) lastBeat = now();
  };
  const timer = setInterval(() => {
    if (!isVisible()) return;
    if (now() - lastBeat > timeoutMs) lose();
  }, CHECK_INTERVAL_MS);
  window.addEventListener("message", onMessage);
  document.addEventListener("visibilitychange", onVisibility);

  function dispose() {
    clearInterval(timer);
    window.removeEventListener("message", onMessage);
    document.removeEventListener("visibilitychange", onVisibility);
  }
  return { dispose };
}
