// @vitest-environment jsdom
// チャットの回答の ```html（言語 html / htm）だけが「実行して見る」の対象。ストリーミング中・ユーザーの発言には出ない

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { LocaleProvider } from "../../i18n";
import { ChatBubble } from "../ai-assistant/panel";

afterEach(cleanup);

function bubble(role: "assistant" | "user", content: string, extra: Record<string, unknown> = {}) {
  return render(
    <LocaleProvider>
      <ChatBubble message={{ role, content, timestamp: "2026-12-03T00:00:00Z" }} {...extra} />
    </LocaleProvider>,
  );
}

const ANSWER = "## 計算機\n\n```html\n<button onclick=\"alert(1)\">x</button>\n```\n\n```js\nconst a = 1;\n```";

describe("ChatBubble の HTML の実行", () => {
  it("```html には「実行して見る」が付く。コードはそのまま見え、押すまで枠は出ない", () => {
    const { container, getByText } = bubble("assistant", ANSWER);
    expect(getByText("Run and view")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.textContent).toContain('<button onclick="alert(1)">x</button>');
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

  it("ストリーミング中はボタンを出さない（ふつうのコードブロック）", () => {
    const { container } = bubble("assistant", ANSWER, { streaming: true });
    expect(container.querySelector('[data-test="html-preview-runner"]')).toBeNull();
    expect(container.textContent).toContain("<button");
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
    expect(container.querySelector("iframe")?.getAttribute("sandbox")).toBe("allow-scripts");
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

