// @vitest-environment jsdom
// URL 貼り付けメニュー: 「動画を埋め込む」は、この環境で再生できる YouTube の動画だけに出す

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { UrlPasteMenu } from "./UrlPasteMenu";
import { LocaleProvider, t } from "../../i18n";

const playback = vi.hoisted(() => ({ value: "direct" as "direct" | null }));
vi.mock("../../lib/youtube-player", () => ({
  youTubePlayback: () => playback.value,
  youTubePlayerSrc: () => "",
}));

const YT = "https://youtu.be/abcDEF_12-3";

function show(url: string) {
  const fns = { onSelectLink: vi.fn(), onSelectBookmark: vi.fn(), onSelectVideo: vi.fn(), onDismiss: vi.fn() };
  render(<LocaleProvider><UrlPasteMenu url={url} position={{ x: 0, y: 0 }} {...fns} /></LocaleProvider>);
  return fns;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  playback.value = "direct";
});

describe("UrlPasteMenu", () => {
  it("YouTube の動画には「動画を埋め込む」を出し、押すと選べる", () => {
    const fns = show(YT);
    fireEvent.click(screen.getByText(t("asset.urlStyleVideo")));
    expect(fns.onSelectVideo).toHaveBeenCalledTimes(1);
    expect(fns.onSelectBookmark).not.toHaveBeenCalled();
  });

  it("YouTube 以外と、再生できない環境では出さない", () => {
    show("https://example.com/");
    expect(screen.queryByText(t("asset.urlStyleVideo"))).toBeNull();
    cleanup();
    playback.value = null;
    show(YT);
    expect(screen.queryByText(t("asset.urlStyleVideo"))).toBeNull();
  });

  it("既定はリンク。矢印キーは出ている項目だけを巡る", () => {
    vi.useFakeTimers();
    const fns = show(YT);
    act(() => { vi.advanceTimersByTime(60); });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(fns.onSelectLink).toHaveBeenCalledTimes(1);
    // 続けて押しても取りこぼさない（時間を進めずに次のキーを押す）
    fireEvent.keyDown(document, { key: "ArrowDown" });
    fireEvent.keyDown(document, { key: "ArrowDown" });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(fns.onSelectVideo).toHaveBeenCalledTimes(1);
  });
});
