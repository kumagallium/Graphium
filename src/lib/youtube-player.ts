// YouTube の再生枠に読み込む URL を決める（純粋関数・外へは出ない）
//
// デスクトップ版の画面は tauri:// で動いていて Referer を送れず、YouTube が再生を断る
// （エラー 153）。そこで macOS では https の中継ページ（public/youtube-player.html）を挟む。
// 枠を許す先は src-tauri/tauri.macos.conf.json の frame-src（中継ページ 1 枚だけ）。
//
// Windows のデスクトップ版では再生枠を開かない（ブラウザで開く）。MCP アプリの枠は Windows でも開くが
// （根拠は ARCHITECTURE.md §6.1「Frames on Windows (WebView2)」と src-tauri/examples/iframe_ipc_probe.rs）、
// 中継ページは別の外部ページなので、Windows の CSP（tauri.windows.conf.json）には足していない。

import { isTauri } from "./platform";
import { isMacLike } from "./shortcut-label";

/** 中継ページ。tauri.macos.conf.json の frame-src と同じであること（テストが確かめる） */
export const YOUTUBE_RELAY_URL = "https://kumagallium.github.io/Graphium/youtube-player.html";
/** Web 版が枠を許す先。vite-csp-plugin.ts の frame-src と同じであること（テストが確かめる） */
export const YOUTUBE_EMBED_BASE = "https://www.youtube-nocookie.com/embed/";

export type YouTubePlayback = "direct" | "relay" | null;

/** この環境での再生のしかた。null は再生できない（ブラウザで開くだけ） */
export function youTubePlayback(): YouTubePlayback {
  if (!isTauri()) return "direct";
  return isMacLike() ? "relay" : null;
}

/** 再生枠の src。videoId は parseYouTubeVideoId を通した 11 文字だけを渡す */
export function youTubePlayerSrc(
  playback: Exclude<YouTubePlayback, null>,
  videoId: string,
  startSeconds = 0,
): string {
  const start = Math.floor(startSeconds) > 0 ? `&start=${Math.floor(startSeconds)}` : "";
  // 中継ページへは # の後ろで渡す（中継ページのサーバーには動画の ID が届かない）
  if (playback === "relay") return `${YOUTUBE_RELAY_URL}#v=${videoId}${start}`;
  return `${YOUTUBE_EMBED_BASE}${videoId}?autoplay=1&playsinline=1&rel=0${start}`;
}
