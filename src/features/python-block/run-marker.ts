// 実行中に画面が落ちたことを、開き直したあとに知らせるための印（Python を同梱している端末だけが使う）。
// 実行の間だけ置き、終わったら消す。画面ごと落ちると消す処理が走らないので残る。
// 同時に動くブロックがあるので、ブロックごとに置く。古い印（7 日より前）は知らせずに捨てる

const KEY = "graphium:python-running";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

type Marks = Record<string, number>;

function read(): Marks {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, number] => typeof e[1] === "number"));
  } catch {
    return {};
  }
}

function write(marks: Marks): void {
  try {
    if (Object.keys(marks).length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(marks));
  } catch {
    // 置けなければ知らせが出ないだけ
  }
}

export function markPythonRunning(blockId: string): () => void {
  write({ ...read(), [blockId]: Date.now() });
  return () => {
    const marks = read();
    delete marks[blockId];
    write(marks);
  };
}

/** 前回このブロックの実行中に落ちていたか。読んだら印を消す（1 回だけ知らせる） */
export function takePythonCrash(blockId: string): boolean {
  const marks = read();
  const at = marks[blockId];
  if (at === undefined) return false;
  delete marks[blockId];
  write(marks);
  return Date.now() - at <= MAX_AGE_MS;
}
