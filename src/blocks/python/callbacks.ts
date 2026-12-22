// Python ブロックの「AI に頼む」の受け口（ホストのノート画面が登録する。エディタごと）
// 置き場の流儀は mcp-app/callbacks.ts と同じ（エディタごとの WeakMap ＋ 購読）。
// ホストの受け口が無いエディタ（SidePeek など）では、ブロックは「AI に頼む」を出さない。

/** blockId と、そのブロックの今のコードを渡す */
export type PythonAskAi = (blockId: string, code: string) => void;

const callbacks = new WeakMap<object, PythonAskAi>();
const listeners = new Set<() => void>();

export function subscribePythonAskAi(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setPythonAskAiCallback(editor: object | null | undefined, cb: PythonAskAi | null): void {
  if (!editor) return;
  if (cb) callbacks.set(editor, cb);
  else callbacks.delete(editor);
  for (const l of [...listeners]) l();
}

export function getPythonAskAiCallback(editor: object | null | undefined): PythonAskAi | undefined {
  return editor ? callbacks.get(editor) : undefined;
}

// 再実行で使われなくなった図の素材を、一覧から隠す口（ホストが登録する。素材の索引はホストが持つ）。
// 渡すのは「前の結果にあって新しい結果に無い」fileId。ホストは、ほかのどこからも使われていないものだけをアーカイブする。
// 登録の無いエディタ（SidePeek など）では何もしない
export type PythonArchiveUnused = (fileIds: string[]) => Promise<void>;

const archiveCallbacks = new WeakMap<object, PythonArchiveUnused>();

export function setPythonArchiveUnusedCallback(editor: object | null | undefined, cb: PythonArchiveUnused | null): void {
  if (!editor) return;
  if (cb) archiveCallbacks.set(editor, cb);
  else archiveCallbacks.delete(editor);
}

export function getPythonArchiveUnusedCallback(editor: object | null | undefined): PythonArchiveUnused | undefined {
  return editor ? archiveCallbacks.get(editor) : undefined;
}

// 実行の前に、未保存の編集を書き終える口（ホストが登録する）。Python は画面と同じプロセスのメモリを使うので、
// 使いすぎると画面ごと落ちうる。登録の無いエディタ（SidePeek など）では待たない
export type PythonSaveFirst = () => Promise<void>;

const saveFirstCallbacks = new WeakMap<object, PythonSaveFirst>();

export function setPythonSaveFirstCallback(editor: object | null | undefined, cb: PythonSaveFirst | null): void {
  if (!editor) return;
  if (cb) saveFirstCallbacks.set(editor, cb);
  else saveFirstCallbacks.delete(editor);
}

export function getPythonSaveFirstCallback(editor: object | null | undefined): PythonSaveFirst | undefined {
  return editor ? saveFirstCallbacks.get(editor) : undefined;
}
