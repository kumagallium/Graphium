// @vitest-environment jsdom
// 詳細パネルの「共有解除」: 解除できたら閉じる。失敗・取り消しでは開いたまま。
// 下端の操作の帯は、右下の丸によけてもらう

import { describe, it, expect, afterEach, vi } from "vitest";

// 詳細パネルはブロック registry を読み込む。pdf ビューアは jsdom に無い API
// （DOMMatrix）を要求するので、他のテストと同じく差し替える
vi.mock("react-pdf", () => ({
  Document: () => null,
  Page: () => null,
  pdfjs: { GlobalWorkerOptions: {} },
}));
vi.mock("../../lib/pdfjs-config", () => ({}));
// BlockNote 実体は jsdom で描けないので、本文は中身を持たない箱に差し替える
vi.mock("../../base/editor", () => ({
  SandboxEditor: () => <div data-testid="fake-editor" />,
}));

import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { SharedLibraryView } from "./SharedLibraryView";
import { __setConfirmResponderForTest } from "../../ui/confirm-dialog";
import { getAvoidedElements } from "../note-tools/NoteToolsDock";
import type { SharedLibraryLoadResult } from "./shared-library-loader";
import type { SharedEntry } from "../../lib/storage/shared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= NoopResizeObserver;

const NOTE: SharedEntry = {
  id: "note-1",
  type: "note",
  author: { name: "佐藤 学生", email: "sato@example.ac.jp" },
  created_at: "2026-08-01T00:00:00.000Z",
  updated_at: "2026-08-20T00:00:00.000Z",
  hash: "sha256:aaa",
  prov: { derived_from: [] },
  version: 1,
  extra: { title: "焼結の記録" },
} as SharedEntry;

const LOAD_RESULT: SharedLibraryLoadResult = {
  entries: {
    note: [NOTE],
    knowledge: [],
    reference: [],
    "data-manifest": [],
    template: [],
    report: [],
    comment: [],
    proposal: [],
  },
  errors: {},
};

function renderView(onUnshare: () => Promise<boolean>) {
  return render(
    <LocaleProvider>
      <SharedLibraryView
        sharedRoot="/tmp/shared-root"
        currentIdentity={{ name: "佐藤 学生", email: "sato@example.ac.jp" }}
        onForkNote={async () => {}}
        onForkKnowledge={async () => {}}
        onUnshare={onUnshare}
        onBack={() => {}}
        loadEntries={async () => LOAD_RESULT}
        readEntryBody={async () => ({ body: new TextEncoder().encode("{}"), verified: true })}
        focusEntryId="note-1"
      />
    </LocaleProvider>,
  );
}

afterEach(() => {
  __setConfirmResponderForTest(null);
  cleanup();
  localStorage.clear();
});

const detail = () => screen.queryByRole("heading", { level: 2, name: "焼結の記録" });
// 表の行にも同じ名前のボタンがあるので、右の欄（後ろ）のものを取る
const unshareButton = () => screen.getAllByRole("button", { name: /^(Unshare|共有解除)$/ }).slice(-1)[0];

async function pressUnshare() {
  await screen.findByRole("heading", { level: 2, name: "焼結の記録" });
  fireEvent.click(unshareButton());
}

describe("詳細パネルの「共有解除」", () => {
  it("解除できたら閉じる", async () => {
    __setConfirmResponderForTest(() => true);
    renderView(async () => true);
    await pressUnshare();
    await waitFor(() => expect(detail()).toBeNull());
  });

  it.each([
    ["失敗", true, false],
    ["取り消し", false, true],
  ])("%sでは開いたまま", async (_name, confirmed, ok) => {
    const onUnshare = vi.fn(async () => ok);
    __setConfirmResponderForTest(() => confirmed);
    renderView(onUnshare);
    await pressUnshare();
    await new Promise((r) => setTimeout(r, 20));
    expect(onUnshare).toHaveBeenCalledTimes(confirmed ? 1 : 0);
    expect(detail()).not.toBeNull();
  });

  it("下端の操作の帯は、右下の丸がよける部品に入る", async () => {
    renderView(async () => true);
    await screen.findByRole("heading", { level: 2, name: "焼結の記録" });
    expect(getAvoidedElements().some((el) => el.contains(unshareButton()))).toBe(true);
  });
});
