// @vitest-environment jsdom
// チャットの回答の ```html（言語 html / htm）だけが「実行して見る」の対象。ストリーミング中・ユーザーの発言には出ない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider, t } from "../../i18n";
import { ChatBubble } from "../ai-assistant/panel";
import { isFreshHtml, markFreshHtml, resetFreshHtml } from "./fresh-html";

afterEach(() => {
  cleanup();
  resetFreshHtml();
});

function bubble(role: "assistant" | "user", content: string, extra: Record<string, unknown> = {}) {
  return render(
    <LocaleProvider>
      <ChatBubble message={{ role, content, timestamp: "2026-12-03T00:00:00Z" }} {...extra} />
    </LocaleProvider>,
  );
}

const ANSWER = "## 計算機\n\n```html\n<button onclick=\"alert(1)\">x</button>\n```\n\n```js\nconst a = 1;\n```";

describe("ChatBubble の HTML の実行", () => {
  it("```html は 1 行のカードに畳まれ、「実行して見る」が付く。コードは「View code」で開き、押すまで枠は出ない", () => {
    const { container, getByText } = bubble("assistant", ANSWER);
    expect(getByText("Run and view")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.querySelector('[data-test="chat-html-card"]')).not.toBeNull();
    // 名前の書き置きが無い HTML のカードの名前は「HTML」
    expect(container.querySelector('[data-test="chat-html-card"]')?.textContent).toContain("HTML");
    expect(container.querySelector('[data-test="chat-html-code"]')).toBeNull();
    fireEvent.click(getByText("View code"));
    expect(container.querySelector('[data-test="chat-html-code"]')?.className).toContain("max-h-[240px]");
    expect(container.textContent).toContain('<button onclick="alert(1)">x</button>');
    fireEvent.click(getByText("Hide code"));
    expect(container.querySelector('[data-test="chat-html-code"]')).toBeNull();
    // ほかの言語のコードには付かない（ボタンは 1 つだけ）
    expect(container.querySelectorAll('[data-test="html-preview-runner"]')).toHaveLength(1);
    expect(container.textContent).toContain("const a = 1;");
  });

  it("html / htm だけ。xml・css・言語なしには付かない", () => {
    for (const lang of ["xml", "css", "xhtml", ""]) {
      const { container } = bubble("assistant", "```" + lang + "\n<p>x</p>\n```");
      expect(container.querySelector('[data-test="html-preview-runner"]'), lang).toBeNull();
      cleanup();
    }
    const { container } = bubble("assistant", "```htm\n<p>x</p>\n```");
    expect(container.querySelector('[data-test="html-preview-runner"]')).not.toBeNull();
  });

  it("書いている途中（囲みが閉じていない）は「HTML を書いています…」だけ。実行は出さず、途中のコードは「View code」で見られる", () => {
    const cut = "## 計算機\n\n```html\n<button>x</button>";
    const { container, getByText, queryByText } = bubble("assistant", cut, { streaming: true });
    expect(container.querySelector('[data-test="html-preview-runner"]')).toBeNull();
    expect(getByText(t("htmlPreview.writing"))).toBeTruthy();
    expect(queryByText("Run and view")).toBeNull();
    expect(container.textContent).not.toContain("<button");
    fireEvent.click(getByText("View code"));
    expect(container.textContent).toContain("<button");
  });

  it("囲みが閉じた完了済みの回答は、ほかの run で loading が続いていても「書いています…」にならず実行できる", () => {
    const { getByText, queryByText } = bubble("assistant", ANSWER, { streaming: true });
    expect(queryByText(t("htmlPreview.writing"))).toBeNull();
    expect(getByText("Run and view")).toBeTruthy();
  });

  it("ユーザーの発言の ```html には付かない", () => {
    const { container } = bubble("user", "```html\n<p>x</p>\n```");
    expect(container.querySelector('[data-test="html-preview-runner"]')).toBeNull();
  });

  it("押すと隔離ページの枠が出る。動かしたあとだけ「ノートに残す」が出て、押すと source と見出しを渡す", async () => {
    const onKeepHtml = vi.fn(async () => {});
    const { container, getByText, queryByText } = bubble("assistant", ANSWER, { onKeepHtml });
    expect(queryByText("Keep in note")).toBeNull();
    fireEvent.click(getByText("Run and view"));
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    fireEvent.click(getByText("Keep in note"));
    await waitFor(() => expect(getByText("Kept")).toBeTruthy());
    expect(onKeepHtml).toHaveBeenCalledWith('<button onclick="alert(1)">x</button>', "計算機");
  });

  it("ノートなしのチャットでは「新しいノートに」", () => {
    const { getByText } = bubble("assistant", ANSWER, { onKeepHtml: async () => {}, keepHtmlKind: "newNote" });
    fireEvent.click(getByText("Run and view"));
    expect(getByText("Keep in a new note")).toBeTruthy();
  });

  it("名前の書き置きのある HTML は「カスタムブロックとして」残す", () => {
    const block =
      '```html\n<script type="application/json" id="graphium-block">{"name":"換算表"}</script><p>x</p>\n```';
    const { getByText } = bubble("assistant", block, { onKeepHtml: async () => {} });
    fireEvent.click(getByText("Run and view"));
    expect(getByText("Keep in note as a custom block")).toBeTruthy();
    cleanup();
    const other = bubble("assistant", block, { onKeepHtml: async () => {}, keepHtmlKind: "newNote" });
    fireEvent.click(other.getByText("Run and view"));
    expect(other.getByText("Keep in a new note as a custom block")).toBeTruthy();
  });

  it("残すための関数が無い画面では、残すボタンを出さない", () => {
    const { getByText, queryByText } = bubble("assistant", ANSWER);
    fireEvent.click(getByText("Run and view"));
    expect(queryByText("Keep in note")).toBeNull();
  });
});

describe("ChatBubble の「置き換える」", () => {
  const block = '```html\n<script type="application/json" id="graphium-block">{"name":"換算表"}</script><p>x</p>\n```';
  const open = (replace: unknown) => {
    const r = bubble("assistant", block, { onKeepHtml: async () => {}, htmlReplace: replace });
    fireEvent.click(r.getByText("Run and view"));
    return r;
  };

  it("置き換え先がちょうど 1 つなら、「残す」の隣に出る。押すと source を渡し、「Replaced」になる", async () => {
    const run = vi.fn(async () => {});
    const { getByText } = open({ nameFor: () => "換算表", run });
    expect(getByText("Keep in note as a custom block")).toBeTruthy();
    fireEvent.click(getByText("Replace “換算表”"));
    await waitFor(() => expect(getByText("Replaced")).toBeTruthy());
    expect(run).toHaveBeenCalledWith(expect.stringContaining("graphium-block"));
  });

  it("置き換え先が無い（nameFor が null）・口を渡さないときは出ない", () => {
    expect(open({ nameFor: () => null, run: async () => {} }).queryByText(/^Replace /)).toBeNull();
    cleanup();
    expect(open(undefined).queryByText(/^Replace /)).toBeNull();
  });

  it("置き換えに失敗したら「Couldn't replace the block.」を出す", async () => {
    const { getByText } = open({
      nameFor: () => "換算表",
      run: async () => {
        throw new Error("x");
      },
    });
    fireEvent.click(getByText("Replace “換算表”"));
    await waitFor(() => expect(getByText("Couldn't replace the block.")).toBeTruthy());
  });
});


describe("ChatBubble のカードの名前・自動実行・下書きの表示", () => {
  const NAMED = '<script type="application/json" id="graphium-block">{"name":"換算表"}</script><p>x</p>';
  const named = "```html\n" + NAMED + "\n```";

  it("名前の書き置きがあれば、カードの名前になる", () => {
    const { container } = bubble("assistant", named);
    expect(container.querySelector('[data-test="chat-html-card"]')?.textContent).toContain("換算表");
  });

  it("書き終えたばかりの目印がある HTML は、押さなくても動かす。作り直されても（再マウント）動き直す", () => {
    markFreshHtml(NAMED);
    const first = bubble("assistant", named);
    expect(first.container.querySelector("iframe")).not.toBeNull();
    cleanup();
    const again = bubble("assistant", named);
    expect(again.container.querySelector("iframe")).not.toBeNull();
  });

  it("親が新しい onKeepHtml で再描画しても、動いている枠は残る", () => {
    markFreshHtml(NAMED);
    const msg = { role: "assistant" as const, content: named, timestamp: "2026-12-03T00:00:00Z" };
    const r = render(
      <LocaleProvider>
        <ChatBubble message={msg} onKeepHtml={async () => {}} />
      </LocaleProvider>,
    );
    const frame = r.container.querySelector("iframe");
    expect(frame).not.toBeNull();
    r.rerender(
      <LocaleProvider>
        <ChatBubble message={msg} onKeepHtml={async () => {}} />
      </LocaleProvider>,
    );
    expect(r.container.querySelector("iframe")).not.toBeNull();
  });

  it("「止める」を押すと目印が消え、作り直されても動き直さない", () => {
    markFreshHtml(NAMED);
    const first = bubble("assistant", named);
    fireEvent.click(first.getByText(t("htmlPreview.closeFrame")));
    expect(first.container.querySelector("iframe")).toBeNull();
    expect(isFreshHtml(NAMED)).toBe(false);
    cleanup();
    expect(bubble("assistant", named).container.querySelector("iframe")).toBeNull();
  });

  it("目印が無い・名前の書き置きが無い HTML は、押したときだけ", () => {
    markFreshHtml("<p>plain</p>");
    const { container } = bubble("assistant", "```html\n<p>plain</p>\n```");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("下書きとして届いているときは「届けた」と「ブロックを見る」を出し、自動では動かさない", () => {
    markFreshHtml(NAMED);
    const show = vi.fn();
    const draft = { subscribe: () => () => {}, blockFor: (s: string) => (s === NAMED ? "blk1" : null), show };
    const { container, getByText } = bubble("assistant", named, { htmlDraft: draft });
    expect(getByText(t("htmlPreview.draftDelivered"))).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
    fireEvent.click(getByText(t("htmlPreview.draftShow")));
    expect(show).toHaveBeenCalledWith("blk1");
  });

  it("下書きになっていない HTML には「届けた」を出さない", () => {
    const draft = { subscribe: () => () => {}, blockFor: () => null, show: vi.fn() };
    const { queryByText } = bubble("assistant", named, { htmlDraft: draft });
    expect(queryByText(t("htmlPreview.draftDelivered"))).toBeNull();
  });
});
