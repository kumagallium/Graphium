// 式を評価する Web Worker で、文字列からコードを作る入口と、評価に要らない入口
// （外への通信・別の Worker・ほかの画面との通信・保存領域）を使えなくする（二重の守り）。
// 式から外側の関数へ届かないことが第一の守りで、これはそれが破れたときの備え。
// Worker の入口でだけ呼ぶ（画面のスレッドやテストのプロセスの組み込みは書き換えない）。
// 原型の凍結はしない（mathjs や依存が、原型と同じ名前の欄へ代入すると落ちるため）

function blocked(): never {
  throw new Error("code generation from strings is disabled");
}

const lock = (target: object, key: string, value: unknown) =>
  Object.defineProperty(target, key, { value, writable: false, configurable: false });

/** 評価に要らない入口。式は計算だけをするので、Worker の外と話す先・読む先は要らない */
const UNUSED_GLOBALS = [
  "fetch", "XMLHttpRequest", "WebSocket", "WebSocketStream", "WebTransport", "EventSource", "FontFace",
  "Worker", "SharedWorker", "BroadcastChannel", "Notification", "indexedDB", "caches",
];
const UNUSED_NAVIGATOR = ["storage", "serviceWorker", "sendBeacon"];

/** 持ち主とその原型から、名前を引けなくする。無い名前は足さない。塞げない環境では、そのままにする */
function hide(holder: object | null | undefined, name: string): void {
  if (!holder || !(name in holder)) return;
  for (let o: object | null = holder; o; o = Object.getPrototypeOf(o)) {
    if (o !== holder && !Object.prototype.hasOwnProperty.call(o, name)) continue;
    try {
      lock(o, name, undefined);
    } catch {
      /* この環境では塞げない。第一の守りは変わらない */
    }
  }
}

export function lockdownWorker(): void {
  // `x instanceof Function` はそのまま通るようにする
  blocked.prototype = Function.prototype;
  const prototypes = [
    Function.prototype,
    Object.getPrototypeOf(async () => {}),
    Object.getPrototypeOf(function* () {}),
    Object.getPrototypeOf(async function* () {}),
  ];
  for (const proto of prototypes) lock(proto, "constructor", blocked);

  // グローバルの持ち物は、自分自身にあるか原型の側にあるので、たどって全部を差し替える
  const replace = (name: string, make: (original: unknown) => unknown) => {
    const original = (globalThis as unknown as Record<string, unknown>)[name];
    if (typeof original !== "function") return;
    const value = make(original);
    for (let o: object | null = globalThis; o; o = Object.getPrototypeOf(o)) {
      if (o === globalThis || Object.prototype.hasOwnProperty.call(o, name)) lock(o, name, value);
    }
  };
  for (const name of ["Function", "eval", "importScripts"]) replace(name, () => blocked);
  for (const name of ["setTimeout", "setInterval"]) {
    replace(name, (original) => (handler: unknown, ...rest: unknown[]) => {
      if (typeof handler !== "function") blocked();
      return (original as (...args: unknown[]) => unknown).call(globalThis, handler, ...rest);
    });
  }

  for (const name of UNUSED_GLOBALS) hide(globalThis, name);
  const { navigator } = globalThis as { navigator?: object };
  for (const name of UNUSED_NAVIGATOR) hide(navigator, name);
}
