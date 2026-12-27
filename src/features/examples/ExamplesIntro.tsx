// 見本への入口の置き方 2 つ。記録がまだ無いホームと、空のノートの下。

import { useState } from "react";
import { X } from "lucide-react";
import { useT } from "@/i18n";
import { ExampleCards } from "./ExampleCards";
import type { ExampleKey } from "./examples";

type Props = { onOpen: (key: ExampleKey) => void; openKey?: ExampleKey | null };

/** 記録がまだ 1 件も無いホーム */
export function HomeExamples(props: Props) {
  const t = useT();
  return (
    <div className="px-1 pb-2 pt-4" data-testid="home-examples">
      <div className="text-[15px] text-foreground">{t("examples.home.empty")}</div>
      <div className="mb-3 mt-1 text-[13px] text-muted-foreground">{t("examples.home.lead")}</div>
      <ExampleCards {...props} />
    </div>
  );
}

const HIDDEN_KEY = "graphium-examples-hidden";

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** 空のノートの下。✕ で閉じたら、この端末では次から出さない（見本はテンプレートの画面に残る） */
export function EmptyNoteExamples(props: Props) {
  const t = useT();
  const [hidden, setHidden] = useState(readHidden);
  if (hidden) return null;
  return (
    <div className="mt-6 max-w-[680px]" data-testid="empty-note-examples">
      <div className="mb-2 flex items-center justify-between gap-2 text-[13px] text-muted-foreground">
        <span>{t("examples.note.lead")}</span>
        <button
          type="button"
          aria-label={t("examples.note.hide")}
          data-tooltip={t("examples.note.hide")}
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(HIDDEN_KEY, "1");
            } catch {
              // 覚えられなくても、いまは閉じる
            }
          }}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <ExampleCards {...props} />
    </div>
  );
}
