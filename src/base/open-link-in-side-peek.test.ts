// @vitest-environment jsdom
// 本文のリンクのクリックとツールバーの「開く」が、noopener なしの window.open に落ちないことの回帰ガード

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { BlockNoteEditor } from "@blocknote/core";
import { classifyEditorLink, openEditorLink, openLinkInSidePeekExtension } from "./open-link-in-side-peek";

let openSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  openSpy = vi.spyOn(window, "open").mockReturnValue(null);
});
afterEach(() => {
  openSpy.mockRestore();
  document.body.innerHTML = "";
});

/** 本文にリンクを 1 つ置いた実物のエディタで、そのリンクの左クリックを流す */
function clickLink(href: string) {
  const editor = BlockNoteEditor.create({
    extensions: [openLinkInSidePeekExtension],
    initialContent: [{ type: "paragraph", content: [{ type: "link", href, content: "link" }] }],
  }) as any;
  const host = document.createElement("div");
  document.body.appendChild(host);
  editor.mount(host);
  const anchor = host.querySelector('a[data-inline-content-type="link"]') as HTMLAnchorElement;
  const view = editor._tiptapEditor.view;
  const event = { target: anchor, button: 0 } as unknown as MouseEvent;
  const handled = view.someProp("handleClick", (f: any) => f(view, 1, event));
  return { handled: !!handled, anchor };
}

const noopenerOnly = () =>
  openSpy.mock.calls.every((c: unknown[]) => String(c[2] ?? "").includes("noopener"));

describe("本文のリンクのクリック", () => {
  it.each([
    "//evil.example/b",
    "  https://evil.example/b",
    "\nhttps://evil.example/b",
    "https:\\\\evil.example\\b",
    "ht\ttps://evil.example/b",
  ])("書き方を変えた外部リンク %j は、既定の window.open に落ちない", (href) => {
    const { handled, anchor } = clickLink(href);
    expect(handled).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    const link = classifyEditorLink(anchor);
    expect(link.kind).toBe("peek");
    expect(new URL(link.url).hostname).toBe("evil.example");
  });

  it("ふつうの https リンクは今までどおり、書かれた URL のままサイドピークへ渡る", () => {
    const { handled, anchor } = clickLink("https://example.com");
    expect(handled).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
    expect(classifyEditorLink(anchor)).toEqual({ kind: "peek", url: "https://example.com" });
  });

  it("アプリ内のリンクと mailto は noopener つきで開く", () => {
    clickLink("#note/abc");
    clickLink("mailto:a@example.com");
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(openSpy.mock.calls[0][0]).toContain("#note/abc");
    expect(noopenerOnly()).toBe(true);
  });

  it("許していないスキームは開かない", () => {
    const { handled } = clickLink("ftp://example.com/x");
    expect(handled).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();
  });
});

describe("ツールバーの「開く」", () => {
  it("noopener つきで開き、危ないスキームは開かない", () => {
    openEditorLink("https://example.com/a");
    openEditorLink("//evil.example/x");
    expect(openSpy).toHaveBeenCalledTimes(2);
    expect(noopenerOnly()).toBe(true);
    openSpy.mockClear();
    openEditorLink("javascript:alert(1)");
    openEditorLink("file:///etc/hosts");
    openEditorLink("");
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("エディタは BlockNote 既定のツールバーを切って差し替え版を出す", () => {
    const src = readFileSync(resolve(__dirname, "editor.tsx"), "utf8");
    expect(src).toContain("linkToolbar={false}");
    expect(src).toContain("<LinkToolbarController linkToolbar={SafeLinkToolbar} />");
  });
});
