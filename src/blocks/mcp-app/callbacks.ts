// mcpApp ブロック → ホスト（note-app）へのコールバック
//
// 道具の結果の静止画は素材として保存する。素材の保存先はホストが持つので、
// データ表と同じくエディタごとにホストが登録し、ブロックは呼ぶだけにする
// （登録の無いエディタ = SidePeek 等では静止画なしで残す）。

import type { UploadAsset } from "./panel-props";

const uploadCallbacks = new WeakMap<object, UploadAsset>();

export function setMcpAppUploadCallback(editor: object | null | undefined, cb: UploadAsset | null): void {
  if (!editor) return;
  if (cb) uploadCallbacks.set(editor, cb);
  else uploadCallbacks.delete(editor);
}

export function getMcpAppUploadCallback(editor: object | null | undefined): UploadAsset | undefined {
  return editor ? uploadCallbacks.get(editor) : undefined;
}

// 結果の表をノートに取り出したとき、表の名前（キャプション）を付ける口。
// 表の名前は注釈の層（tableMeta）にあり、その持ち主はホストなので、静止画と同じくホストが登録する
// （登録の無いエディタでは名前なしの表になる。表はそのまま使える）
export type SetTableCaption = (blockId: string, caption: string) => void;

const captionCallbacks = new WeakMap<object, SetTableCaption>();

export function setMcpAppTableCaptionCallback(editor: object | null | undefined, cb: SetTableCaption | null): void {
  if (!editor) return;
  if (cb) captionCallbacks.set(editor, cb);
  else captionCallbacks.delete(editor);
}

export function getMcpAppTableCaptionCallback(editor: object | null | undefined): SetTableCaption | undefined {
  return editor ? captionCallbacks.get(editor) : undefined;
}

// 置いた直後の空のカスタムブロックから「AI に作ってもらう」を始める口。
// ノートの横のチャットを開き、入力欄に書き出しの文を入れて、このブロックを置き換え先として覚えるのはホストの仕事
// （ブロックは blockId を渡すだけ。登録の無いエディタ = SidePeek・読み取り専用では段ごと出さない）
export type AskAiForBlock = (blockId: string) => void;

const askAiCallbacks = new WeakMap<object, AskAiForBlock>();

// 登録はホストの effect で行うので、ノートを開いた直後はブロックのほうが先に描かれる。
// 登録・解除を知らせて、段が後から出る（消える）ようにする
const askAiListeners = new Set<() => void>();

export function subscribeMcpAppAskAi(listener: () => void): () => void {
  askAiListeners.add(listener);
  return () => {
    askAiListeners.delete(listener);
  };
}

export function setMcpAppAskAiCallback(editor: object | null | undefined, cb: AskAiForBlock | null): void {
  if (!editor) return;
  if (cb) askAiCallbacks.set(editor, cb);
  else askAiCallbacks.delete(editor);
  for (const listener of [...askAiListeners]) listener();
}

export function getMcpAppAskAiCallback(editor: object | null | undefined): AskAiForBlock | undefined {
  return editor ? askAiCallbacks.get(editor) : undefined;
}
