// 手書きの画像を選んだときの書式ツールバーに出る「書き直す」ボタン。
//
// 「書き終える」で作った画像には、線のデータがしまってある（png-ink）。画像を読んで、しまってあれば
// ボタンを出す。押すと、その画像を、線が入った手書きの欄に戻す。画像のファイルは素材に残る。

import { useEffect, useState } from "react";
import { Signature } from "lucide-react";
import { useT } from "../../i18n";
import { serializeStrokes } from "./ink-model";
import { readInkFromPng, type InkPayload } from "./png-ink";

type Props = { editor: any; blockId: string; url: string };

// 同じ画像を選び直すたびに読み直さない（null は「線のデータが無い」）
const cache = new Map<string, InkPayload | null>();

async function loadInk(editor: any, url: string): Promise<InkPayload | null> {
  if (cache.has(url)) return cache.get(url) ?? null;
  let found: InkPayload | null = null;
  try {
    const resolved: string = (await editor.resolveFileUrl?.(url)) ?? url;
    const response = await fetch(resolved);
    if (response.ok) found = readInkFromPng(new Uint8Array(await response.arrayBuffer()));
  } catch {
    // 読めない画像（外の URL など）には出さない
    found = null;
  }
  cache.set(url, found);
  return found;
}

/** 画像のブロックを、線が入った手書きの欄に替える */
export function replaceImageWithInk(editor: any, blockId: string, ink: InkPayload): boolean {
  const block = editor?.getBlock?.(blockId);
  if (!block || block.type !== "image") return false;
  editor.replaceBlocks(
    [block],
    [{ type: "ink", props: { strokes: serializeStrokes(ink.strokes), height: ink.height, zoom: ink.zoom } }],
  );
  return true;
}

export function InkRewriteToolbarButton({ editor, blockId, url }: Props) {
  const t = useT();
  const [ink, setInk] = useState<InkPayload | null>(() => cache.get(url) ?? null);
  useEffect(() => {
    let alive = true;
    void loadInk(editor, url).then((found) => {
      if (alive) setInk(found);
    });
    return () => {
      alive = false;
    };
  }, [editor, url]);

  if (!ink) return null;
  const label = t("ink.rewrite");
  return (
    <button
      onClick={() => replaceImageWithInk(editor, blockId, ink)}
      data-tooltip={label}
      aria-label={label}
      // サイズ・角丸は同じツールバーに並ぶ BlockNote 標準ボタン（36px 角・rounded-md）に合わせる
      className="bn-button inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/5"
      data-test="inkRewriteButton"
    >
      <Signature size={18} />
    </button>
  );
}
