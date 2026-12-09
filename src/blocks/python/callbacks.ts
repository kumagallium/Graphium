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
