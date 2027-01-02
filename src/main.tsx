// 最初に置く: 枠の中で開かれたデスクトップ版は、ここで止まる
import "./lib/frame-guard";
import { releaseBackgroundWorkOnStartup } from "./lib/background-work";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { migrateFromProvnote } from "./lib/migration";
import { applyTheme } from "./lib/theme";
import { applyFontMode, getSelectedLatinFont, getSelectedJpFont, applyColorMode, getSelectedColorMode, getSelectedTheme } from "./features/settings";
import { isOcrNativeEnabled } from "./features/settings/store";
import { setOcrNativeEnabledReader } from "./lib/ocr";
import { NoteApp } from "./note-app";
import { LocaleProvider } from "./i18n";
import { restartSidecar, startSidecar, stopSidecar } from "./lib/sidecar";
import { initMenuListener, onMenuAction } from "./lib/menu-events";
import { initUiZoomInput, initViewportZoom, lockPhoneAutoZoom } from "./lib/ui-zoom";
import { initPageOffsetReset } from "./lib/page-offset-reset";
import { UiZoomOverlays } from "./features/ui-zoom";
import { initUpdater } from "./lib/updater";
import { isTauri } from "./lib/platform";
import { installApiAuthFetch } from "./lib/api-auth-fetch";
import { setInProcessBackend } from "./lib/in-process-backend";
import { installExternalLinkHandler } from "./lib/external-link";
import { createCloseRequestHandler, installPageExitFlush } from "./lib/flush-on-exit";
import { flushMeetingRecordingOnExit } from "./features/meeting-recorder/flush-on-exit";
import { installBackspaceNavigationGuard } from "./lib/backspace-navigation-guard";
import "./app.css";
import { installTooltips } from "./ui/tooltip";
import { ConfirmHost } from "./ui/confirm-dialog";
import { UndoToastHost } from "./ui/undo-toast";
import { AppErrorBoundary } from "./ui/app-error-boundary";
import { getDemoId } from "./lib/demo/demo-mode";
import { DemoBanner } from "./features/demo/DemoBanner";
import { DemoTour } from "./features/demo/DemoTour";
import { initDemoEntry } from "./features/demo/entry";
import { getViewerTarget } from "./lib/viewer-window";
import { ViewerWindow } from "./features/viewer-window/ViewerWindow";
import { setFrameTicketIssuer } from "./lib/isolated-frame-tickets";
import { tauriFrameTickets } from "./in-process/frame-tickets";

// ── 別ウィンドウ（参照用の表示ウィンドウ）として開かれたか ──
// 別ウィンドウは 1 つのノートだけを出すページ。sidecar・メニュー・自動更新・アプリの終了処理は
// メインのウィンドウだけが持つ（別ウィンドウでも動かすと sidecar が 2 つ立つ）。
const viewerTarget = getViewerTarget();

// 画像の文字読みが、端末内モデルを使う設定かを読めるようにする（lib から設定の層へ依存させない）
setOcrNativeEnabledReader(isOcrNativeEnabled);

// セルフホストの合言葉（X-Graphium-Token）を API への fetch すべてに足す（描画前に包む）
installApiAuthFetch();

// iPad: 中核を画面の中で動かすビルドでは、sidecar の代わりにここで起こす
if (__GRAPHIUM_IN_PROCESS_CORE__) {
  const core = import("./in-process/start").then((m) => m.startInProcessCore());
  core.catch((e) => console.error("[main] in-process core failed:", e));
  // 置き場への登録は今すぐ行う（後の startSidecar がこれを見る）。先に来た要求は、起き終わるまで待つ
  setInProcessBackend(async (request) => (await core).fetch(request));
  // 隔離ページ（自作のブロック・MCP の画面）は、枠ごとに Rust から切符をもらって出す
  setFrameTicketIssuer(tauriFrameTickets);
}

if (isTauri()) {
  // 外部リンク（<a target="_blank"> / 出典 URL）を OS ブラウザで開けるようにする。
  // Tauri WebView は target="_blank" を素通しすると何も起きないため横取りする。
  installExternalLinkHandler();
}

// iPhone: 小さい入力欄に触れたときに画面全体が拡大されて戻らなくなるのを止める
lockPhoneAutoZoom();
// iPad・iPhone: キーボードを閉じたあと、画面が上へずれたまま下に白い帯が残るのを戻す
initPageOffsetReset();

// ── Tauri 環境: sidecar サーバー起動 + メニュー + 自動更新 ──
if (isTauri() && !viewerTarget) {
  // sidecar 起動を await し、失敗時もアプリは続行（AI 機能のみ無効化）
  startSidecar().then((ok) => {
    if (!ok) console.warn("[main] sidecar 起動失敗 — AI 機能は利用不可");
  });
  initMenuListener();
  // 拡大縮小のキー（Ctrl/⌘ + ± / 0）と Ctrl + ホイール。倍率の実体は Rust が持つ（lib/ui-zoom.ts）
  initUiZoomInput();
  // iPad は pageZoom だと組み直さずにはみ出すので、viewport の幅と倍率で当てる
  if (__GRAPHIUM_IN_PROCESS_CORE__) initViewportZoom();
  // メニュー > Backend > Restart Backend のハンドラ
  onMenuAction("restart-backend", () => {
    restartSidecar().then((ok) => {
      console.log(`[main] sidecar restart ${ok ? "succeeded" : "failed"}`);
    });
  });
  // 自動更新チェック。設定 > About の「更新を自動で確認する」が OFF なら何も予約しない
  // （設定を切り替えた時点で updater 側が予約を張り直すので再起動は不要）。
  initUpdater();
  // Rust 側の CloseRequested → prevent_close → 'app-close-requested' emit を受けて
  // エディタの未保存の編集を書き出し、sidecar を停止し、shutdown_ack で Rust に終了許可を返す。
  // 書き出しは sidecar を止める前（保存先が sidecar 経由だと書けなくなる）。どちらも上限つきで、
  // 返らなくても ACK を送る（lib/flush-on-exit.ts）。
  (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const { invoke } = await import("@tauri-apps/api/core");
    const onCloseRequested = createCloseRequestHandler({
      stopSidecar,
      beforeFlush: flushMeetingRecordingOnExit,
      ack: () => invoke("shutdown_ack"),
    });
    await listen("app-close-requested", () => void onCloseRequested());
  })();
}

// ── タブを閉じる・リロードする・隠れるとき: 未保存の編集の書き出しを始める ──
// デスクトップのリロードもここを通る。確認ダイアログは Web 版だけ（デスクトップの終了は
// 上の経路で書き終わりを待てる）
// 別ウィンドウも編集できるので同じ扱い（デスクトップの別ウィンドウは、閉じる前に Rust が待つ）
installPageExitFlush({ confirmWhenUnsaved: !isTauri() });

// ── 文字を書けない場所の Backspace で前の画面へ戻らないようにする（WebKit の既定動作） ──
installBackspaceNavigationGuard();

// ── 共通ツールチップ（data-tooltip 属性の要素に出す） ──
installTooltips();

// ── マイグレーション（provnote → graphium） ──
if (!viewerTarget) migrateFromProvnote();

// ── フォント・色モード適用（読みやすさ設定） ──
applyFontMode(getSelectedLatinFont(), getSelectedJpFont());
applyColorMode(getSelectedColorMode());
applyTheme(getSelectedTheme());

// ── 見本モード（?demo=<id>）: 帯の分だけアプリの高さを縮める印（app.css の html[data-demo]） ──
// 別ウィンドウには帯を出さない（見本のデータを読むことだけ引き継ぐ）
const demoId = viewerTarget ? null : getDemoId();
if (demoId) {
  document.documentElement.dataset.demo = demoId;
}
// リンクで行き先が指定されて来たか（指定が無ければ既定の画面を補う）。順路が行き先を奪わないために使う
const demoCameWithTarget = demoId ? initDemoEntry() : false;

// ── エントリーポイント ──
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LocaleProvider>
      {/* 描画中のエラーで画面が真っ白のまま残らないように、再読み込みの入口と中身を出す */}
      <AppErrorBoundary>
      {viewerTarget ? (
        <ViewerWindow initialTarget={viewerTarget} />
      ) : (
        <>
          <NoteApp />
          {/* 見本モードの帯。本人のノートへ戻る・最初から */}
          {demoId && <DemoBanner />}
          {demoId && <DemoTour cameWithTarget={demoCameWithTarget} />}
          {/* 拡大縮小の短い表示と、画面が狭い環境の案内。どの画面でも出るようルートに置く */}
          <UiZoomOverlays />
          {/* 確認ダイアログ（window.confirm の代わり。デスクトップ版では window.confirm が素通りするため） */}
          <ConfirmHost />
        </>
      )}
      {/* 「〜しました　元に戻す」。本体と別ウィンドウの両方で使う */}
      <UndoToastHost />
      </AppErrorBoundary>
    </LocaleProvider>
  </StrictMode>
);

// ── 起動スプラッシュを閉じる（デスクトップ版） ──
// main ウィンドウは tauri.conf で visible=false にしてあり、その間 public/
// splash.html が表示されている。
//
// **ここで requestAnimationFrame を待ってはいけない。** 非表示の WebView は
// 描画フレームを回さないので rAF のコールバックは発火せず、app_ready が永久に
// 呼ばれない。v0.45.1 では「ピクセルが出てから切り替える」つもりで rAF を
// 2 回挟み、その結果 Rust 側の 20 秒フォールバックが毎回スプラッシュを閉じて
// いた（= 全ユーザーが毎起動 20 秒待たされた）。
//
// render() は初回マウントを同期でコミットするので、この時点で DOM は組み上
// がっている。reveal_main は show() → close() の順なので、main が表示された
// フレームでそのまま中身が描かれる。
//
// sidecar の起動は待たない ── 待たせても AI を使わない利用者の起動が遅く
// なるだけで、起動中であることはサイドバーのナレッジ節が示す。
if (isTauri() && !viewerTarget) {
  // 再読み込みで残った Rust 側の裏作業の保持（スリープ止め）を掃除する
  releaseBackgroundWorkOnStartup();
  void import("@tauri-apps/api/core")
    .then(({ invoke }) => invoke("app_ready"))
    .catch((e) => console.error("[main] app_ready invoke failed", e));
}
