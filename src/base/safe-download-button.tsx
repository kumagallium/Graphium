// 書式ツールバーの「ダウンロード」ボタン。
//
// BlockNote 既定のボタンは window.open を noopener なしで呼ぶ（外の URL を開くと、開いた先の
// ページがこちらのタブを差し替えられる）。表示条件と見た目・文言は既定と同じにして、
// 開き方だけを差し替える。外の URL は http / https だけを noopener,noreferrer つきで開く。
// 保存先の実体（blob: / data:）とアプリ自身の URL は、これまでどおり開く。

import { blockHasType } from "@blocknote/core";
import { useBlockNoteEditor, useComponentsContext, useDictionary, useEditorState } from "@blocknote/react";
import type { ReactElement } from "react";
import { isSameOriginHref, openExternalUrl } from "../lib/external-link";
import { ownGet } from "../lib/own-table";

/** ダウンロードの行き先を開く。開いてよい形でなければ何もしない */
export function openDownloadUrl(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl, window.location.href);
  } catch {
    return;
  }
  if (url.protocol === "blob:" || url.protocol === "data:" || isSameOriginHref(url.href)) {
    window.open(url.href);
    return;
  }
  // デスクトップは OS のブラウザで開く（external-link.ts）
  if (url.protocol === "http:" || url.protocol === "https:") void openExternalUrl(url.href);
}

export function SafeFileDownloadButton() {
  const dict = useDictionary();
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor<any, any, any>();

  const block = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selected = editor.getSelection()?.blocks || [editor.getTextCursorPosition().block];
      if (selected.length !== 1) return undefined;
      const only: any = selected[0];
      return blockHasType(only, editor, only.type, { url: "string" }) ? only : undefined;
    },
  });

  if (block === undefined) return null;
  const tooltips = dict.formatting_toolbar.file_download.tooltip as Record<string, string>;
  const label = ownGet(tooltips, block.type) || tooltips["file"];

  const onClick = () => {
    editor.focus();
    const url = String((block as any).props.url ?? "");
    if (!url) return;
    if (!editor.resolveFileUrl) openDownloadUrl(url);
    else void editor.resolveFileUrl(url).then(openDownloadUrl);
  };

  return (
    <Components.FormattingToolbar.Button
      className="bn-button"
      data-test="fileDownload"
      label={label}
      mainTooltip={label}
      // 既定のボタンと同じ絵（Remix Icon の download-2-fill）
      icon={
        <svg width="1em" height="1em" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M4 19H20V12H22V20C22 20.5523 21.5523 21 21 21H3C2.44772 21 2 20.5523 2 20V12H4V19ZM14 9H19L12 16L5 9H10V3H14V9Z" />
        </svg>
      }
      onClick={onClick}
    />
  );
}

/** 標準アイテム列のダウンロードボタンを差し替える */
export function withSafeDownloadButton(items: ReactElement[]): ReactElement[] {
  return items.map((item) =>
    item.key === "fileDownloadButton" ? <SafeFileDownloadButton key="fileDownloadButton" /> : item,
  );
}
