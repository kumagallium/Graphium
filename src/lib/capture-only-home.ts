// ノートを開いていない間、画面を「記録だけの画面」（MobileCaptureView）にするかの決まり
//
// 記録だけの画面は、スマホのブラウザで開いた Web 版のためのもの。書いたものを送信の列に積み、
// あとでクラウドの保存先へ送って、パソコンで整理する（manual の「スマホでの記録」）。
// iPad・iPhone のアプリ（中核を画面の中で動かすビルド）は、端末の中にノートも AI もあるので、
// 幅が狭くても普通のホーム・左ナビ・右下の丸を出す。出さないと、ノートにも設定にも行けなくなる
// （iPhone と、iPad でほかのアプリと並べて幅が 768px を割ったとき）

export function isCaptureOnlyHome(state: {
  /** 幅が 768px 以上か */
  isDesktop: boolean;
  /** ノートを開いているか */
  hasActiveFile: boolean;
  /** 中核を画面の中で動かすビルド（iPad・iPhone のアプリ）か */
  inProcessCore: boolean;
}): boolean {
  return !state.isDesktop && !state.hasActiveFile && !state.inProcessCore;
}
