// アプリが隠れている間に切れた送信を、戻ってから送り直す。
//
// iOS は画面をロックすると通信を切る（延長を頼んでも約 30 秒）。長い返事を待っていた送信は
// 失敗で終わるが、利用者から見ればロックしただけなので、戻ったら同じ内容を自動で送り直す。
// 2 回動いても困らない送信（AI への問い合わせ）だけに使うこと。MCP の道具には使わない。

/** 通信そのものが切れた・つながらなかった（相手が断った場合は含まない） */
export class ConnectionLostError extends TypeError {}

const MAX_RESENDS = 3;
/** 戻った直後は無線がつながりきっていないことがあるので、少し待ってから送る */
const WAIT_MS = [500, 2_000, 4_000];

let hiddenCount = 0;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hiddenCount++;
  });
}

const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException("The operation was aborted.", "AbortError");

/** 画面が見えるようになってから ms だけ待つ */
function untilVisible(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", arm);
      signal.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      done();
      reject(abortReason(signal));
    };
    const arm = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      timer = setTimeout(() => {
        done();
        resolve();
      }, ms);
    };
    if (signal.aborted) return reject(abortReason(signal));
    document.addEventListener("visibilitychange", arm);
    signal.addEventListener("abort", onAbort, { once: true });
    arm();
  });
}

/**
 * send を呼び、隠れている間に切れたなら戻ってから呼び直す。
 * 本文の途中で切れることもあるので、少しずつ流れる応答（SSE）以外は読み終えてから返す。
 */
export async function resendAfterSleep(send: () => Promise<Response>, signal: AbortSignal): Promise<Response> {
  let slept = false;
  for (let resends = 0; ; resends++) {
    const before = hiddenCount;
    const startedHidden = document.hidden;
    try {
      const res = await send();
      if (!res.body || res.headers.get("content-type")?.includes("event-stream")) return res;
      return new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
    } catch (e) {
      slept ||= startedHidden || document.hidden || hiddenCount !== before;
      if (signal.aborted || !(e instanceof ConnectionLostError) || !slept || resends >= MAX_RESENDS) throw e;
      await untilVisible(WAIT_MS[resends], signal);
    }
  }
}
