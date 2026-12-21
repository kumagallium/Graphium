// @vitest-environment jsdom
// 件数に数えない項目（補完など）だけのときの IngestToast の見出し・ピル・エラー表示のテスト。

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { IngestToast, type IngestToastItem } from "./IngestToast";
import { LocaleProvider, t } from "../../i18n";
import type { ReactElement } from "react";

afterEach(cleanup);

const renderToast = (ui: ReactElement) => render(<LocaleProvider>{ui}</LocaleProvider>);

const base: IngestToastItem = { id: "bf", status: "generating", noteTitle: "補完タイトル", excludeFromCount: true };

function minimize() {
  fireEvent.click(screen.getByLabelText(t("ingest.minimize")));
}

describe("IngestToast（件数に数えない項目だけ）", () => {
  it("展開表示の見出しは項目のタイトルになる", () => {
    renderToast(<IngestToast state={{ items: [base] }} onDismiss={() => {}} />);
    expect(screen.getAllByText("補完タイトル").length).toBeGreaterThan(0);
  });

  it("実行中のピルは 0/0 ではなくタイトルを出す", () => {
    const { container } = renderToast(<IngestToast state={{ items: [base] }} onDismiss={() => {}} />);
    minimize();
    expect(container.textContent).not.toContain("0/0");
    expect(container.textContent).toContain("補完タイトル");
  });

  it("エラーで終わったときのピルはエラーアイコン（チェックではない）で赤系", () => {
    const { container } = renderToast(
      <IngestToast state={{ items: [{ ...base, status: "error", result: "boom" }] }} onDismiss={() => {}} />,
    );
    minimize();
    expect(container.querySelector("button")?.className).toContain("destructive");
    expect(container.querySelector("svg.text-destructive")).not.toBeNull();
    expect(container.querySelector("svg.text-emerald-600")).toBeNull();
  });

  it("長い進み具合の文は、題の行とは別の折り返す行に出る（横にはみ出させない）", () => {
    const progress = "作っています… 資料 1/337 · 作成・更新したトピック 3 件 · 2 本目「とても長い資料の題」のトピックを書いています（5/12）（窓 2/9）";
    renderToast(<IngestToast state={{ items: [{ ...base, progress }] }} onDismiss={() => {}} />);
    const line = screen.getByTestId("ingest-progress");
    expect(line.textContent).toBe(progress);
    expect(line.className).toContain("whitespace-normal");
    expect(line.className).toContain("break-words");
    // 題の行（縮まない detail が並ぶ flex）の中には入れない
    expect(line.parentElement?.querySelector(".flex")?.contains(line)).toBe(false);
  });

  it("終わった項目には進み具合の行を出さない", () => {
    renderToast(
      <IngestToast state={{ items: [{ ...base, status: "success", progress: "古い進み具合", result: "done" }] }} onDismiss={() => {}} />,
    );
    expect(screen.queryByTestId("ingest-progress")).toBeNull();
  });

  it("success の action ボタンを押せる", () => {
    const onClick = vi.fn();
    renderToast(
      <IngestToast
        state={{ items: [{ ...base, status: "success", action: { label: "詳細", onClick } }] }}
        onDismiss={() => {}}
      />,
    );
    fireEvent.click(screen.getByText("詳細"));
    expect(onClick).toHaveBeenCalled();
  });
});

describe("IngestToast の所要時間", () => {
  it("終わった項目には確定の所要時間、走っているステージには経過時間が出る", () => {
    const now = Date.now();
    renderToast(
      <IngestToast
        state={{
          items: [
            { id: "1", status: "success", noteTitle: "note1", result: "2 wiki(s)", startedAt: now - 83_000, endedAt: now - 0 },
            {
              id: "p",
              status: "generating",
              noteTitle: "pipeline",
              stages: [
                { key: "topics", label: "Topics", status: "running", detail: "1/3", startedAt: now - 8_000 },
                { key: "lint", label: "Lint", status: "pending" },
              ],
            },
          ],
        }}
        onDismiss={() => {}}
      />,
    );
    expect(screen.getByTestId("ingest-elapsed").textContent).toBe("1m 23s");
    const stageElapsed = screen.getAllByTestId("ingest-stage-elapsed");
    expect(stageElapsed).toHaveLength(1);
    expect(stageElapsed[0].textContent).toMatch(/^[89]s$/);
  });
});

describe("IngestToast（終わったあと自動で閉じるか）", () => {
  it("全部成功なら 5 秒後に閉じる", () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      renderToast(<IngestToast state={{ items: [{ id: "a", status: "success", noteTitle: "A" }] }} onDismiss={onDismiss} />);
      vi.advanceTimersByTime(6000);
      expect(onDismiss).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keepOpen の案内は自動では閉じない", () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      renderToast(<IngestToast state={{ items: [{ id: "a", status: "success", noteTitle: "案内", keepOpen: true }] }} onDismiss={onDismiss} />);
      vi.advanceTimersByTime(60_000);
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("失敗した項目があれば自動では閉じない", () => {
    vi.useFakeTimers();
    try {
      const onDismiss = vi.fn();
      renderToast(
        <IngestToast
          state={{ items: [
            { id: "a", status: "success", noteTitle: "A" },
            { id: "f", status: "error", noteTitle: "書き直せなかったトピック 7 件", result: "boom" },
          ] }}
          onDismiss={onDismiss}
        />,
      );
      vi.advanceTimersByTime(60_000);
      expect(onDismiss).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("埋め込みの失敗の知らせだけのとき、見出しは「完了: 0 件生成」でなく項目の題になる", () => {
    const item: IngestToastItem = {
      id: "embedding-failure",
      status: "error",
      noteTitle: "埋め込み（Embedding）の生成に失敗しています",
      result: "直るまで、検索は文字の一致で行います。",
      excludeFromCount: true,
    };
    const { container } = renderToast(<IngestToast state={{ items: [item] }} onDismiss={() => {}} />);
    expect(container.textContent).toContain("埋め込み（Embedding）の生成に失敗しています");
    expect(container.textContent).not.toContain("0 件");
  });
});
