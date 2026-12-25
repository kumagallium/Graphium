// エディタ本文内のリンククリックを引き取る拡張。
//
// BlockNote(Tiptap) の Link 拡張（priority 1000）は clickHandler プラグインを持ち、
// リンククリック時に `window.open(href, target)` を呼ぶ（noopener なし。開いた先のページが
// こちらのタブを差し替えられる）。Graphium では外部の http(s) リンクを「サイドピークのリーダー」で
// 開き、それ以外は noopener つきで開くので、この標準動作は全部止める。
//
// ProseMirror の `handleClick` は `someProp` で最初に true を返したプラグインで
// 打ち切られる。Tiptap は priority の高い拡張のプラグインを先に並べるため、
// Link（1000）より高い priority でこの拡張を差し込み、リンククリックで true を返して
// Link の clickHandler を評価させない。
//
// 実際のサイドピーク表示は note-app.tsx / side-peek.tsx の click ハンドラが担当する
// （同じ classifyEditorLink で判定する）。
//
// 判定は href の文字列ではなく、ブラウザが解決した後の URL（anchor.href）で行う。
// `//host` や先頭の空白などの書き方で判定をすり抜けないようにするため。

import { Extension as TiptapExtension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";
import { createExtension } from "@blocknote/core";
import { isSameOriginHref, openExternalUrl } from "../lib/external-link";
import { isTauri } from "../lib/platform";
import { safeExternalHref } from "../lib/safe-href";

export type EditorLink =
  /** 外部の http(s) リンク。サイドピークのリーダーで開く */
  | { kind: "peek"; url: string }
  /** アプリ内のリンク・mailto など。openEditorLink で開く */
  | { kind: "open"; url: string };

/** 本文の <a href> の行き先を、解決後の URL で分類する */
export function classifyEditorLink(anchor: Element): EditorLink {
  const raw = anchor.getAttribute("href") ?? "";
  let resolved: URL;
  try {
    resolved = new URL(raw, window.location.href);
  } catch {
    return { kind: "open", url: "" };
  }
  const isWeb = resolved.protocol === "http:" || resolved.protocol === "https:";
  // 書いたとおりの http(s) はそのまま渡す（素材の索引は書かれた URL で引くため）
  const writtenAbsolute = /^https?:\/\//i.test(raw);
  if (isWeb && (writtenAbsolute || resolved.origin !== window.location.origin)) {
    return { kind: "peek", url: writtenAbsolute ? raw : resolved.href };
  }
  return { kind: "open", url: raw ? resolved.href : "" };
}

/**
 * リンクを新しいタブ（デスクトップは OS のブラウザ）で開く。相対の URL も受ける。
 * 開くのは safeExternalHref が通すスキームと、アプリ自身を指すものだけ。
 */
export function openEditorLink(rawUrl: string): void {
  if (!rawUrl) return;
  let url: string;
  try {
    url = new URL(rawUrl, window.location.href).href;
  } catch {
    return;
  }
  if (isSameOriginHref(url)) {
    // デスクトップはアプリ内の URL を OS のブラウザへ渡さない
    if (!isTauri()) window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  if (safeExternalHref(url)) void openExternalUrl(url);
}

const pluginKey = new PluginKey("openLinkInSidePeek");

const tiptapExt = TiptapExtension.create({
  name: "openLinkInSidePeek",
  // Link 拡張は priority 1000。それより高くして handleClick を先に評価する。
  priority: 10000,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: pluginKey,
        props: {
          handleClick(view, _pos, event) {
            const target = event.target as HTMLElement | null;
            const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
            if (!anchor) return false;
            const link = classifyEditorLink(anchor);
            // true を返して BlockNote の Link clickHandler（window.open）を打ち切る。
            // サイドピーク表示は note-app / side-peek の click ハンドラ側で行う。
            if (link.kind === "peek") return true;
            // 以下は BlockNote の clickHandler が開いていたもの（本文のリンク・左クリック・編集中）。
            // それ以外のアンカー（ブロックの中のダウンロードリンクなど）には触らない
            if (event.button !== 0 || !view.editable) return false;
            if (anchor.getAttribute("data-inline-content-type") !== "link") return false;
            openEditorLink(link.url);
            return true;
          },
        },
      }),
    ];
  },
});

export const openLinkInSidePeekExtension = createExtension({
  key: "open-link-in-side-peek",
  tiptapExtensions: [tiptapExt],
});
