// 手書きの画像を選んだときの書式ツールバーに出る「書き直す」ボタン。
//
// 「書き終える」で作った画像には、線のデータがしまってある（png-ink）。画像を読んで、しまってあれば
// ボタンを出す。押すと、その画像を、線が入った手書きの欄に戻す。画像のファイルは素材に残る。

import { useEffect, useState } from "react";
import { Signature } from "lucide-react";
import { useT } from "../../i18n";
import { serializeStrokes } from "./ink-model";
import { readInkFromPng, type InkPayload } from "./png-ink";
import { keptImageProps } from "./insert-ink-image";
import { getActiveProvider } from "../../lib/storage/registry";
import { isLocalMediaRef } from "../asset-browser/local-media-ref";

type Props = { editor: any; blockId: string; url: string };

// 同じ画像を選び直すたびに読み直さない（null は「読めたが、線のデータが無い」）。
// 読めなかったとき（通信・保存先の一時的な失敗）は覚えない。次に選んだときに読み直す
const cache = new Map<string, InkPayload | null>();

/** 「書き終える」で作った直後の画像の線を覚える（ファイルを読み直さなくても、すぐ書き直せる） */
export function rememberInkForImage(url: string, ink: InkPayload): void {
  cache.set(url, ink);
}

/** 画像のバイト列を読む。保存先から直接読めればそれを使い、だめなら表示用の URL から読む */
async function readImageBytes(editor: any, url: string): Promise<Uint8Array | null> {
  try {
    const provider = getActiveProvider();
    const fileId = provider.extractFileId(url);
    if (fileId && provider.readMediaBytes) {
      const bytes = await provider.readMediaBytes(fileId);
      if (bytes) return bytes;
    }
  } catch {
    // 下の読み方に落とす
  }
  try {
    const resolved: string = (await editor.resolveFileUrl?.(url)) ?? url;
    // 外部の URL のままのものは読まない（画像を選んだだけで宛先へ要求が出るのを防ぐ）。
    // 保存先の URL は resolveFileUrl で別の URL になる
    if (resolved === url && !isLocalMediaRef(url)) return null;
    const response = await fetch(resolved);
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
  } catch {
    // 読めない画像（外の URL など）
  }
  return null;
}

async function loadInk(editor: any, url: string): Promise<InkPayload | null> {
  if (cache.has(url)) return cache.get(url) ?? null;
  const bytes = await readImageBytes(editor, url);
  if (!bytes) return null;
  const found = readInkFromPng(bytes);
  cache.set(url, found);
  return found;
}

/** 画像のブロックを、線が入った手書きの欄に替える */
export function replaceImageWithInk(editor: any, blockId: string, ink: InkPayload): boolean {
  const block = editor?.getBlock?.(blockId);
  if (!block || block.type !== "image") return false;
  // 作り直さずに種類だけ変える（id が同じなら、注釈・ラベル・リンクが付いたまま残る）。
  // 画像の説明文や表示幅は欄の props に持ち回る
  editor.updateBlock(block, {
    type: "ink",
    props: {
      strokes: serializeStrokes(ink.strokes),
      height: ink.height,
      zoom: ink.zoom,
      fromImage: keptImageProps(block.props),
    },
  });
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
      className="bn-button inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10"
      data-test="inkRewriteButton"
    >
      <Signature size={18} />
    </button>
  );
}
