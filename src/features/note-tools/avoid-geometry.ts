// 右下に出るもの（「＋」のまとまり・トースト）が、チャットの入力欄をどちらへよけるかの共通の決まり
//
// - 右端に寄せたパネル（ノート・素材・共有ノートの右パネル）で、左に場所があれば → 左へ（本文側の右下）
// - それ以外（真ん中に置いた入力欄・全画面のパネル・狭いウィンドウ）→ 上へ
// 「＋」とトーストが同じ決まりで動くので、どちらも同じ場所に縦に並ぶ（トーストは「＋」の上に積む。app.css）

type Box = { left: number; top: number; right: number; bottom: number };

/** 部品の右端が画面の右端からこれ以内なら、右に寄せたパネルとみなす（右パネルの横にはアイコンの列 40〜48px がある） */
export const RIGHT_DOCK_SLACK = 80;
/** 部品の左にこれだけ空いていれば、左へよける（幅 360px のトースト＋左右の余白） */
export const SIDE_MIN_ROOM = 400;

/** この部品は左へよけるか（false なら上へよける） */
export function avoidToLeft(box: Box, viewportWidth: number): boolean {
  const dockedRight = box.right >= viewportWidth - RIGHT_DOCK_SLACK;
  return dockedRight && box.left >= SIDE_MIN_ROOM;
}
