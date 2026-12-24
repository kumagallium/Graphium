// @vitest-environment jsdom
// MaterialVersionsSection（素材の詳細の「版」の並び）のテスト

import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { LocaleProvider, syncLocale } from "../../i18n";
import { MaterialVersionsSection } from "./MaterialVersionsSection";
import type { MediaIndex, MediaIndexEntry } from "./media-index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

const photo = (fileId: string, uploadedAt: string, revisionOf?: string): MediaIndexEntry => ({
  fileId,
  name: `crumb-${fileId}.png`,
  type: "image",
  mimeType: "image/png",
  url: "",
  thumbnailUrl: "",
  uploadedAt,
  usedIn: [],
  ...(revisionOf ? { revisionOf } : {}),
});

const v1 = photo("v1", "2026-11-01T00:00:00.000Z");
const v2 = photo("v2", "2026-11-02T00:00:00.000Z", "v1");
const v3 = photo("v3", "2026-11-03T00:00:00.000Z", "v2");
const indexOf = (media: MediaIndexEntry[]): MediaIndex => ({ version: 1, updatedAt: "2026-11-03T00:00:00.000Z", media });

const renderIt = (ui: React.ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);

describe("MaterialVersionsSection", () => {
  it("版が 1 つなら何も出さない", () => {
    renderIt(<MaterialVersionsSection entry={v1} mediaIndex={indexOf([v1])} />);
    expect(screen.queryByTestId("material-versions")).toBeNull();
  });

  it("mediaIndex が無ければ何も出さない", () => {
    renderIt(<MaterialVersionsSection entry={v1} mediaIndex={null} />);
    expect(screen.queryByTestId("material-versions")).toBeNull();
  });

  it("行を押すと onSwitchAsset が呼ばれ、開いている版では呼ばれない", () => {
    const onSwitchAsset = vi.fn();
    renderIt(<MaterialVersionsSection entry={v3} mediaIndex={indexOf([v1, v2, v3])} onSwitchAsset={onSwitchAsset} />);
    const rows = screen.getAllByTestId("material-version");
    expect(rows).toHaveLength(3);
    // 新しい順: v3（開いている）, v2, v1
    fireEvent.click(rows[0]);
    expect(onSwitchAsset).not.toHaveBeenCalled();
    fireEvent.click(rows[1]);
    expect(onSwitchAsset).toHaveBeenCalledTimes(1);
    expect(onSwitchAsset.mock.calls[0][0].fileId).toBe("v2");
  });

  it("onSwitchAsset が無ければ押せない並び（ボタンにならない）", () => {
    renderIt(<MaterialVersionsSection entry={v3} mediaIndex={indexOf([v1, v2, v3])} />);
    expect(screen.getAllByTestId("material-version")).toHaveLength(3);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("英語では、使っているノートが 1 件なら単数で出す", () => {
    syncLocale("en");
    try {
      const use = (noteId: string, blockId: string) => ({ noteId, noteTitle: noteId, blockId });
      const one = { ...v1, usedIn: [use("n1", "b1"), use("n1", "b2")] };
      const two = { ...v2, usedIn: [use("n1", "b3"), use("n2", "b4")] };
      renderIt(<MaterialVersionsSection entry={v3} mediaIndex={indexOf([one, two, v3])} />);
      const rows = screen.getAllByTestId("material-version").map((r) => r.lastElementChild?.textContent);
      expect(rows).toEqual(["Not used", "2 notes", "1 note"]);
    } finally {
      syncLocale("ja");
    }
  });
});
