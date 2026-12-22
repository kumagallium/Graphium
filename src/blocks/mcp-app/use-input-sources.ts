// 図のブロックの「入力の出どころ」を、ノートの今の表と照らす（フック）
//
// ノートの文書が変わったら、間を置いて照らし直す（打鍵のたびには読まない）。
// 結果が変わったときだけ新しい値にする。enabled が false（他人のノート・エディタが無い）のときは照らさない。

import { useEffect, useRef, useState } from "react";
import { checkInputSources, type InputSource, type InputSourceStatus } from "./input-sources";
import { HTML_TABLES_REFRESH_MS } from "./use-html-tables";

export function useInputSourceStatus(
  sources: InputSource[],
  editor: any,
  enabled: boolean,
  /** ブロックに残した入力（欄の値が記録と合うかを確かめる） */
  input: Record<string, unknown> | null,
): InputSourceStatus[] | null {
  const [statuses, setStatuses] = useState<InputSourceStatus[] | null>(null);
  const seq = useRef(0);
  // sources は中身で見分ける。input はブロックの props から作った同じ値（中身が変わったときだけ新しい）
  const key = JSON.stringify(sources);

  useEffect(() => {
    if (!enabled || !editor || sources.length === 0) {
      setStatuses(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastKey = "";
    const run = async () => {
      const mine = ++seq.current;
      let next: InputSourceStatus[];
      try {
        next = await checkInputSources(editor.document, sources, input);
      } catch {
        return;
      }
      if (cancelled || mine !== seq.current) return;
      // 表の中身（table）は比べない。状態と、描き直しに入れる値だけで見分ける
      const nextKey = JSON.stringify(next.map((s) => [s.field, s.state, s.state === "changed" ? s.text : ""]));
      if (nextKey === lastKey) return;
      lastKey = nextKey;
      setStatuses(next);
    };
    void run();
    const unsubscribe = editor.onChange?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void run(), HTML_TABLES_REFRESH_MS);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (typeof unsubscribe === "function") unsubscribe();
    };
    // sources は key で見分ける（毎回作り直される配列で読み直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, editor, key, input]);

  return statuses;
}
