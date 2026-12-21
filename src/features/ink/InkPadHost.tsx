// 書く画面をエディタにつなぐ部品（note-app / SidePeek が、自分のエディタごとに 1 つ置く）
//
// スラッシュメニューの「手書き」から開き、「ノートに入れる」で PNG を素材に保存して、
// 標準の画像ブロックとして入れる。

import { useCallback, useEffect, useState } from "react";
import { t } from "../../i18n";
import { InkPad, type InkPadResult } from "./InkPad";
import { inkFileName } from "./ink-model";
import { insertInkImage } from "./insert-ink-image";
import { setInkPadCallback } from "./slash-item";

type InkPadHostProps = {
  editor: any;
  /** 画像を素材に保存して、ノートに書く URL を返す。無ければ入口を登録しない */
  upload?: (file: File) => Promise<string>;
};

export function InkPadHost({ editor, upload }: InkPadHostProps) {
  const [request, setRequest] = useState<{ anchorBlockId: string | null } | null>(null);

  useEffect(() => {
    if (!editor || !upload) return;
    setInkPadCallback(editor, (anchorBlockId) => setRequest({ anchorBlockId }));
    return () => setInkPadCallback(editor, null);
  }, [editor, upload]);

  const handleDone = useCallback(
    async (result: InkPadResult) => {
      if (!upload || !request) throw new Error("no upload");
      const name = inkFileName(t("ink.filePrefix"), new Date());
      const url = await upload(new File([result.blob], name, { type: "image/png" }));
      if (!insertInkImage(editor, request.anchorBlockId, { url, name, cssWidth: result.cssWidth })) {
        throw new Error("no place to insert");
      }
      setRequest(null);
    },
    [editor, upload, request],
  );

  return <InkPad open={request !== null} onClose={() => setRequest(null)} onDone={handleDone} />;
}
