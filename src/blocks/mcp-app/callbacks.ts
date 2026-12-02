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
