// AI やほかの人が作った中身をノートに入れるときの守り。
//
// 本文に入った外部画像は use-remote-image-import が確認なしで取りに行く（利用者が貼った Web の
// 内容を残すため）。AI の出力・共有のテンプレート・「変更の提案」にはこれを当てない: 画像の URL を
// 決めたのは利用者ではなく、取得するだけで、URL の中身や取り込んだことが外へ出るため。
// 控えた URL は「押すまで読み込まない」枠のまま残る。
//
// 控えは URL 単位でアプリを閉じるまで持つ（ブロック id だと、複製・移動・取り消しで入り直すと
// 「新しい画像」になるため）。前提: 差し込む経路はすべてここを通すこと。

import { parseMarkdownToBlocksWithMath } from "../../features/math/markdown-math";

const heldUrls = new Set<string>();

/** この URL の画像は自動で取り込まない */
export function isRemoteImageHeld(url: string): boolean {
  return heldUrls.has(url);
}

/**
 * ブロックの木（子も含む）の画像の URL を、自動の取り込みから外す。
 * 差し込む**前**に呼ぶこと（差し込むとすぐ変更通知が走る）。
 */
export function holdRemoteImages(blocks: unknown): void {
  if (!Array.isArray(blocks)) return;
  for (const raw of blocks) {
    const b = raw as { type?: string; props?: { url?: unknown }; children?: unknown };
    if (b?.type === "image" && typeof b.props?.url === "string" && b.props.url) {
      heldUrls.add(b.props.url);
    }
    holdRemoteImages(b?.children);
  }
}

/** AI の出力（Markdown）をブロックにする。中の外部画像は自動では取り込まない */
export function parseAiMarkdownToBlocks(editor: unknown, markdown: string): any[] {
  const blocks = parseMarkdownToBlocksWithMath(editor, markdown);
  holdRemoteImages(blocks);
  return blocks;
}

/** テスト用。控えを空にする */
export function resetHeldRemoteImages(): void {
  heldUrls.clear();
}
