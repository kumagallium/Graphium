// 重なる順番（z-index）の基準。数字をあちこちに書かず、ここから使う。
//   浮かせたサイドピーク 100 ＜ 全画面のダイアログ・その暗幕（DIALOG_LAYER）＜ メニュー・小窓（Dropdown 9999）
// ダイアログがピークの下に潜らず、ダイアログの中から開くメニューがダイアログの上に出る。
// Tailwind が拾えるよう、クラスは完全な文字列で持つ。
// gph-dialog-layer は目印だけのクラス（開いている間は Esc で横パネルを閉じない: hooks/use-escape-close）
export const DIALOG_LAYER = "gph-dialog-layer z-[110]";

// 確認ダイアログ（confirm-dialog.tsx）。どのモーダル（Modal は z-[9999]）・メニューより上に出す。
// 設定画面などモーダルの中から確認を求めるので、下に潜ると確認が見えないまま操作が止まる
export const CONFIRM_LAYER = "z-[10050]";

// MCP Apps のパネルを大きく開いたとき（McpAppPanel）。ウインドウいっぱいに覆う。
// ダイアログ（110）・サイドピークより上、メニュー・モーダル（9998〜9999。道具の呼び出しの承認も Modal）と
// 確認ダイアログ（10050）より下。承認や確認が全画面の下に潜らない
export const PANEL_FULLSCREEN_LAYER = "z-[9000]";

// 右下に出たまま残る案内（NarrowScreenZoomHint）。サイドピーク（100）より上、ダイアログ（110）より下。
// 閉じるまで消えないので、ダイアログより上に置くと、右下の決定ボタンを隠して押せなくする
export const HINT_LAYER = "z-[105]";
