// 録音を始める前に、文字起こしのモデルがあるかを確かめる。
// 無いと分かるのが「録り終えて文字にする段」だと、話した分が無駄になるため。
// 読めない・一覧に無いときは「ある」とみなす（文字にする段の model-missing の扱いが受ける）。

import * as meetingApi from "../meeting-recorder/api";
import type { MeetingModelSize } from "../meeting-recorder/types";

/** 取得済みと分かった大きさ。次からは待たずに始める */
const ready = new Set<MeetingModelSize>();

export const isVoiceModelKnownReady = (size: MeetingModelSize): boolean => ready.has(size);

export async function isVoiceModelReady(size: MeetingModelSize): Promise<boolean> {
  if (ready.has(size)) return true;
  try {
    const found = (await meetingApi.getModelStatus()).find((m) => m.size === size);
    if (!found) return true;
    if (found.present) ready.add(size);
    return found.present;
  } catch {
    return true;
  }
}

/** 文字にする段で model-missing が返った（消された）: 覚えた結果を捨てる */
export function forgetVoiceModelReady(size: MeetingModelSize): void {
  ready.delete(size);
}

/** テスト用 */
export function resetVoiceModelReadyForTest(): void {
  ready.clear();
}
