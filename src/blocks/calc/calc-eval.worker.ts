// 計算ブロックの式を評価する Web Worker。
// 式は利用者の書いたもの（共有・取り込んだノートのものもある）で、終わらない計算がありうる。
// 画面のスレッドで走らせず、呼び出し側（eval-client.ts）が時間切れで terminate する。
import { setCalcTranslator } from "./engine";
import { loadMathJs } from "./mathjs-loader";
import { buildCalcView } from "./table-view";
import { toWireView, viewOptionsOf, type CalcEvalRequest, type CalcEvalResponse } from "./eval-wire";
import { ownGet } from "../../lib/own-table";
import { lockdownWorker } from "./worker-lockdown";

// 式を受け取る前に、文字列からコードを作る入口を塞ぐ（mathjs はこのあとで読み込まれる）
lockdownWorker();

const post = (message: CalcEvalResponse) => (self as unknown as Worker).postMessage(message);

self.onmessage = async (ev: MessageEvent<CalcEvalRequest>) => {
  const { id, source, tables, rowNames, options, messages } = ev.data;
  setCalcTranslator((key, params) => {
    const text = ownGet(messages, key) ?? key;
    return params ? text.replace(/\{(\w+)\}/g, (m, name: string) => ownGet(params, name) ?? m) : text;
  });
  try {
    post({ type: "result", id, view: toWireView(await buildCalcView(source, tables, rowNames, viewOptionsOf(options))) });
  } catch {
    post({ type: "result", id, view: null });
  }
};

// 読み込みが終わってから式を受け取る（読み込みの時間を、計算の時間に数えない）
loadMathJs().then(
  () => post({ type: "ready" }),
  () => post({ type: "failed" }),
);
